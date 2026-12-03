CREATE TABLE assistant_conversation (
    user_id BIGINT NOT NULL,
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    title VARCHAR(64) NOT NULL,
    revision INT NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (user_id, id),
    KEY ix_assistant_conversation_recent (user_id, updated_at DESC, id DESC),
    CONSTRAINT fk_assistant_conversation_user FOREIGN KEY (user_id) REFERENCES app_user (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE assistant_turn (
    user_id BIGINT NOT NULL,
    conversation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    turn_no INT NOT NULL,
    user_text TEXT NOT NULL,
    attachment_name VARCHAR(200),
    attachment_text TEXT,
    reply_text MEDIUMTEXT NOT NULL,
    PRIMARY KEY (user_id, conversation_id, turn_no),
    CONSTRAINT fk_assistant_turn_conversation FOREIGN KEY (user_id, conversation_id)
        REFERENCES assistant_conversation (user_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
