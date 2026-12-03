package io.calcqc;

import io.calcqc.AssistantController.Attachment;
import io.calcqc.AssistantController.Message;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class AssistantHistory {
    private static final int PAGE_SIZE = 24;

    record Summary(UUID id, String title, Instant updatedAt) {}
    record Page(List<Summary> conversations, boolean hasMore) {}
    record DisplayAttachment(String name) {}
    record DisplayMessage(String role, String text, DisplayAttachment attachment) {}
    record Conversation(UUID id, int revision, List<DisplayMessage> messages) {}

    private final JdbcTemplate jdbc;

    AssistantHistory(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    Page list(long userId, int page) {
        if (page < 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "无效的历史对话页码");
        var rows = jdbc.query("""
                SELECT id, title, updated_at FROM assistant_conversation
                WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?
                """, (rs, i) -> new Summary(UUID.fromString(rs.getString("id")), rs.getString("title"),
                rs.getTimestamp("updated_at").toInstant()), userId, PAGE_SIZE + 1, (long) page * PAGE_SIZE);
        return new Page(rows.stream().limit(PAGE_SIZE).toList(), rows.size() > PAGE_SIZE);
    }

    @Transactional(readOnly = true)
    public Conversation open(long userId, UUID id) {
        int revision = revision(userId, id);
        var messages = new ArrayList<DisplayMessage>();
        jdbc.query("""
                SELECT user_text, attachment_name, reply_text FROM assistant_turn
                WHERE user_id = ? AND conversation_id = ? AND turn_no <= ? ORDER BY turn_no
                """, rs -> {
            String name = rs.getString("attachment_name");
            messages.add(new DisplayMessage("user", rs.getString("user_text"), name == null ? null : new DisplayAttachment(name)));
            messages.add(new DisplayMessage("assistant", rs.getString("reply_text"), null));
        }, userId, id.toString(), revision);
        return new Conversation(id, revision, messages);
    }

    List<Message> context(long userId, UUID id, int expected) {
        var current = findRevision(userId, id);
        if (expected == 0 && current.isEmpty()) return new ArrayList<>();
        if (current.orElseThrow(AssistantHistory::notFound) != expected) throw changed();
        var messages = new ArrayList<Message>();
        jdbc.query("""
                SELECT user_text, attachment_name, attachment_text, reply_text FROM assistant_turn
                WHERE user_id = ? AND conversation_id = ? AND turn_no BETWEEN ? AND ? ORDER BY turn_no
                """, rs -> {
            String name = rs.getString("attachment_name");
            String reply = rs.getString("reply_text");
            messages.add(new Message("user", rs.getString("user_text"),
                    name == null ? null : new Attachment(name, rs.getString("attachment_text"))));
            messages.add(new Message("assistant", reply.substring(0, Math.min(reply.length(), 6000)), null));
        }, userId, id.toString(), Math.max(1, expected - 3), expected);
        return messages;
    }

    @Transactional
    public void append(long userId, UUID id, int expected, Message message, String reply) {
        if (expected == 0) {
            try {
                jdbc.update("INSERT INTO assistant_conversation (user_id, id, title, revision) VALUES (?, ?, ?, 1)",
                        userId, id.toString(), title(message));
            } catch (DuplicateKeyException error) {
                throw changed();
            }
        } else if (jdbc.update("""
                UPDATE assistant_conversation SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP(6)
                WHERE user_id = ? AND id = ? AND revision = ?
                """, userId, id.toString(), expected) == 0) {
            throw changed();
        }

        Attachment attachment = message.attachment();
        jdbc.update("""
                INSERT INTO assistant_turn (user_id, conversation_id, turn_no, user_text, attachment_name, attachment_text, reply_text)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, userId, id.toString(), expected + 1, message.text(), attachment == null ? null : attachment.name(),
                attachment == null ? null : attachment.text(), reply);
    }

    void delete(long userId, UUID id) {
        jdbc.update("DELETE FROM assistant_conversation WHERE user_id = ? AND id = ?", userId, id.toString());
    }

    private int revision(long userId, UUID id) {
        return findRevision(userId, id).orElseThrow(AssistantHistory::notFound);
    }

    private Optional<Integer> findRevision(long userId, UUID id) {
        return jdbc.query("SELECT revision FROM assistant_conversation WHERE user_id = ? AND id = ?",
                (rs, i) -> rs.getInt(1), userId, id.toString()).stream().findFirst();
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "对话不存在或已删除");
    }

    private static ResponseStatusException changed() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "对话已有更新，请从历史对话重新打开");
    }

    private static String title(Message message) {
        String text = message.text().replaceAll("(?U)\\s+", " ").strip();
        if (text.isEmpty() && message.attachment() != null) text = message.attachment().name();
        if (text.isEmpty()) return "新对话";
        return text.codePointCount(0, text.length()) <= 60 ? text : text.substring(0, text.offsetByCodePoints(0, 60)) + "…";
    }
}
