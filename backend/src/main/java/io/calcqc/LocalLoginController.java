package io.calcqc;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.session.ChangeSessionIdAuthenticationStrategy;
import org.springframework.security.web.authentication.session.CompositeSessionAuthenticationStrategy;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfAuthenticationStrategy;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/auth")
class LocalLoginController {
    private static final Set<String> LOCAL_HOSTS = Set.of("localhost", "127.0.0.1", "::1", "[::1]");

    record LoginOptions(boolean usernameOnly) {
    }

    private final Accounts accounts;
    private final boolean enabled;
    private final CompositeSessionAuthenticationStrategy sessions;
    private final HttpSessionSecurityContextRepository contexts = new HttpSessionSecurityContextRepository();

    LocalLoginController(Accounts accounts, HttpSessionCsrfTokenRepository csrfTokens,
            @Value("${calcqc.local-username-login:false}") boolean enabled,
            @Value("${server.address:}") String listenAddress) {
        this.accounts = accounts;
        this.enabled = enabled;
        if (enabled && !"127.0.0.1".equals(listenAddress)) {
            throw new IllegalStateException("Local username login requires server.address=127.0.0.1");
        }
        this.sessions = new CompositeSessionAuthenticationStrategy(List.of(
                new ChangeSessionIdAuthenticationStrategy(), new CsrfAuthenticationStrategy(csrfTokens)));
    }

    @GetMapping("/options")
    LoginOptions options(HttpServletRequest request) {
        return new LoginOptions(available(request));
    }

    @PostMapping("/local-login")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void login(@Valid @RequestBody Accounts.Username credentials,
            HttpServletRequest request, HttpServletResponse response) {
        if (!available(request)) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "当前地址未启用本机用户名登录");

        var user = accounts.loadOrCreateLocalUser(credentials.username());
        var authentication = UsernamePasswordAuthenticationToken.authenticated(user.getUsername(), null, user.getAuthorities());
        sessions.onAuthentication(authentication, request, response);

        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        contexts.saveContext(context, request, response);
    }

    private boolean available(HttpServletRequest request) {
        return enabled && "127.0.0.1".equals(request.getRemoteAddr()) && LOCAL_HOSTS.contains(request.getServerName());
    }
}
