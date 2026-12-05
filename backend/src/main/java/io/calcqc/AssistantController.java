package io.calcqc;

import static io.calcqc.WorkspaceData.*;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.net.http.HttpClient;
import java.security.Principal;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/assistant")
class AssistantController {
    record Model(String id, String label, boolean available, List<String> thinkingLevels) {}
    record Reply(String text, DraftPatch draft, MarketPrices marketPrices, MarketPrices catalogMarketPrices) {}
    record ErrorResponse(String message) {}
    record DraftPatch(long catalogRevision, List<DraftRow> items) {}
    record DraftRow(UUID brandId, String name, String wholesale, String market, Integer quantity) {}
    record AgentBrand(UUID brandId, String name, String wholesale, String market) {}
    record AgentWorkspace(long catalogRevision, List<AgentBrand> brands, Snapshot snapshot, boolean canEditCatalog) {}
    record AgentChat(String model, String thinkingLevel, List<Message> messages, AgentWorkspace workspace) {}

    record Attachment(
            @NotBlank(message = "附件名不能为空")
            @Size(max = 200, message = "附件名不能超过 200 字符") String name,
            @NotBlank(message = "附件内容不能为空")
            @Size(max = 10000, message = "附件不能超过 10,000 字符") String text) {}
    record Message(
            @NotBlank(message = "消息角色不能为空") String role,
            @NotNull(message = "消息内容不能为空")
            @Size(max = 6000, message = "消息内容过长") String text,
            @Valid Attachment attachment) {}
    record Cursor(@NotNull UUID id, @NotNull @Min(0) Integer revision) {}
    record Chat(
            @NotBlank(message = "请选择模型")
            @Size(max = 120, message = "模型名称过长") String model,
            @Size(max = 16, message = "思考强度格式不正确") String thinkingLevel,
            @NotNull(message = "请填写消息")
            @Size(min = 1, max = 9, message = "请发送 1 到 9 条消息") List<@NotNull @Valid Message> messages,
            @Valid Cursor conversation) {}

    private final Accounts accounts;
    private final Workspace workspace;
    private final AssistantHistory history;
    private final RestClient agent;

    AssistantController(Accounts accounts, Workspace workspace, AssistantHistory history,
            @Value("${calcqc.agent-url}") String agentUrl) {
        this.accounts = accounts;
        this.workspace = workspace;
        this.history = history;
        var requests = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(2)).build());
        requests.setReadTimeout(Duration.ofSeconds(60));
        this.agent = RestClient.builder().baseUrl(agentUrl).requestFactory(requests).build();
    }

    @GetMapping("/models")
    Model[] models() {
        try {
            return agent.get().uri("/models").retrieve().body(Model[].class);
        } catch (RestClientException error) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "智能助手服务暂不可用，请刷新重试。");
        }
    }

    @PostMapping("/chat")
    Reply chat(Principal principal, @RequestHeader(value = "X-Workspace-User", required = false) String user,
            @Valid @RequestBody Chat chat) {
        var account = account(principal, user);
        var cursor = chat.conversation();
        if (cursor == null) return reply(account, chat, chat.messages());

        var message = chat.messages().get(0);
        if (chat.messages().size() != 1 || !"user".equals(message.role())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提交本轮用户消息");
        }
        var messages = history.context(account.id(), cursor.id(), cursor.revision());
        messages.add(message);
        var reply = reply(account, chat, messages);
        history.append(account.id(), cursor.id(), cursor.revision(), message, reply.text());
        return reply;
    }

    @GetMapping("/conversations")
    AssistantHistory.Page conversations(Principal principal, @RequestHeader("X-Workspace-User") String user,
            @RequestParam(defaultValue = "0") int page) {
        return history.list(userId(principal, user), page);
    }

    @GetMapping("/conversations/{id}")
    AssistantHistory.Conversation conversation(Principal principal, @RequestHeader("X-Workspace-User") String user,
            @PathVariable UUID id) {
        return history.open(userId(principal, user), id);
    }

    @DeleteMapping("/conversations/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteConversation(Principal principal, @RequestHeader("X-Workspace-User") String user, @PathVariable UUID id) {
        history.delete(userId(principal, user), id);
    }

    private Reply reply(Accounts.Account account, Chat chat, List<Message> messages) {
        var state = workspace.load(account.id());
        var brands = state.catalog().brands().stream().map(brand -> new AgentBrand(
                brand.id(), brand.name(), brand.wholesale().toPlainString(),
                brand.market() == null ? null : brand.market().toPlainString())).toList();
        var context = new AgentWorkspace(state.catalog().revision(), brands, state.snapshot(), account.role().canEditCatalog());
        try {
            var request = new AgentChat(chat.model(), chat.thinkingLevel(), messages, context);
            var reply = agent.post().uri("/chat").body(request).retrieve().body(Reply.class);
            if (reply == null || reply.text() == null || reply.text().isBlank()) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "智能助手暂时无法回复，请重试。");
            }
            return reply;
        } catch (RestClientResponseException error) {
            var body = error.getResponseBodyAs(ErrorResponse.class);
            String message = body == null || body.message() == null ? "智能助手暂时无法回复，请重试。" : body.message();
            throw new ResponseStatusException(error.getStatusCode(), message);
        } catch (ResourceAccessException error) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "智能助手连接中断或超时，请重试。");
        } catch (RestClientException error) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "智能助手暂时无法回复，请重试。");
        }
    }

    @PostMapping("/market-prices")
    Snapshot saveMarketPrices(Principal principal, @RequestHeader(value = "X-Workspace-User", required = false) String user,
            @Valid @RequestBody MarketPrices prices) {
        return workspace.saveMarketPrices(userId(principal, user), prices);
    }

    @PostMapping("/catalog-market-prices")
    Catalog saveCatalogMarketPrices(Principal principal, @RequestHeader(value = "X-Workspace-User", required = false) String user,
            @Valid @RequestBody MarketPrices prices) {
        return workspace.saveCatalogMarketPrices(userId(principal, user), prices);
    }

    private long userId(Principal principal, String user) {
        return account(principal, user).id();
    }

    private Accounts.Account account(Principal principal, String user) {
        var account = accounts.require(principal.getName());
        if (!Long.toString(account.id()).equals(user)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "会话账号已改变，请重新登录");
        }
        return account;
    }
}
