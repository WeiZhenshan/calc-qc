package io.calcqc;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class Accounts implements UserDetailsService {
    private static final String USERNAME_PATTERN = "[A-Za-z0-9_.-]{3,32}";
    private static final String USERNAME_MESSAGE = "用户名须为 3 至 32 位英文字母、数字或 ._-";

    record Username(@NotNull @Pattern(regexp = USERNAME_PATTERN, message = USERNAME_MESSAGE) String username) {
    }

    record Credentials(
            @NotNull @Pattern(regexp = USERNAME_PATTERN, message = USERNAME_MESSAGE) String username,
            @NotNull @Size(min = 8, max = 72, message = "密码长度须为 8 至 72 个字符") String password) {
    }

    record PasswordChange(
            @NotNull @Size(min = 1, max = 72, message = "请输入有效的当前密码") String currentPassword,
            @NotNull @Size(min = 8, max = 72, message = "新密码长度须为 8 至 72 个字符") String newPassword) {
    }

    record Account(long id, String username, String passwordHash, AccountRole role) {
    }

    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwords;

    Accounts(JdbcTemplate jdbc, PasswordEncoder passwords) {
        this.jdbc = jdbc;
        this.passwords = passwords;
    }

    @Transactional
    public void register(Credentials credentials) {
        checkPasswordByteLength(credentials.password(), "密码");
        try {
            insert(credentials.username(), credentials.password());
        } catch (DuplicateKeyException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "用户名已存在");
        }
    }

    UserDetails loadOrCreateLocalUser(String username) {
        var account = find(username);
        if (account.isPresent()) return userDetails(account.get());
        try {
            insert(username, UUID.randomUUID().toString());
        } catch (DuplicateKeyException e) {
            // Another request created this username after the lookup.
        }
        return loadUserByUsername(username);
    }

    private void insert(String username, String password) {
        jdbc.update("INSERT INTO app_user (username, password_hash) VALUES (?, ?)",
                normalize(username), passwords.encode(password));
    }

    void changePassword(Account account, PasswordChange change) {
        checkPasswordByteLength(change.currentPassword(), "当前密码");
        checkPasswordByteLength(change.newPassword(), "新密码");
        if (!passwords.matches(change.currentPassword(), account.passwordHash())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "当前密码不正确");
        }
        int updated = jdbc.update("UPDATE app_user SET password_hash = ? WHERE id = ? AND password_hash COLLATE ascii_bin = ?",
                passwords.encode(change.newPassword()), account.id(), account.passwordHash());
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "密码已更改，请用最新密码重试");
        }
    }

    Account require(String username) {
        return find(username).orElseThrow(() -> new UsernameNotFoundException("账号不存在"));
    }

    @Override
    public UserDetails loadUserByUsername(String username) {
        return userDetails(require(username));
    }

    private static UserDetails userDetails(Account account) {
        return User.withUsername(account.username()).password(account.passwordHash()).roles(account.role().name()).build();
    }

    private Optional<Account> find(String username) {
        return jdbc.query("SELECT id, username, password_hash, account_role FROM app_user WHERE username = ?",
                (rs, i) -> new Account(rs.getLong(1), rs.getString(2), rs.getString(3), AccountRole.valueOf(rs.getString(4))),
                normalize(username)).stream().findFirst();
    }

    private static void checkPasswordByteLength(String password, String label) {
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "的 UTF-8 长度最多为 72 字节");
        }
    }

    private static String normalize(String username) {
        return username.trim().toLowerCase(Locale.ROOT);
    }
}
