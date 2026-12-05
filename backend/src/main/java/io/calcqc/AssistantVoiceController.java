package io.calcqc;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.security.Principal;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/assistant/voice")
class AssistantVoiceController {
    private static final long MAX_BYTES = 10L * 1024 * 1024;
    private static final String DASHSCOPE_PATH = "/api/v1/services/aigc/multimodal-generation/generation";
    private static final Map<String, String> AUDIO_FORMATS = Map.ofEntries(
            Map.entry("audio/webm", "webm"), Map.entry("video/webm", "webm"),
            Map.entry("audio/mp4", "mp4"), Map.entry("video/mp4", "mp4"),
            Map.entry("audio/m4a", "m4a"), Map.entry("audio/x-m4a", "m4a"),
            Map.entry("audio/ogg", "ogg"), Map.entry("application/ogg", "ogg"),
            Map.entry("audio/wav", "wav"), Map.entry("audio/x-wav", "wav"));

    record Availability(boolean available) {}
    record Transcript(String text) {}
    record DashScopeResponse(Transcript output) {}

    private final Accounts accounts;
    private final String apiKey;
    private final String endpoint;
    private final String model;
    private final RestClient speech;

    AssistantVoiceController(Accounts accounts,
            @Value("${calcqc.speech.api-key}") String apiKey,
            @Value("${calcqc.speech.url}") String endpoint,
            @Value("${calcqc.speech.model}") String model) {
        this.accounts = accounts;
        this.apiKey = apiKey.strip();
        String host = this.apiKey.startsWith("sk-sp-")
                ? "token-plan.cn-beijing.maas.aliyuncs.com" : "dashscope.aliyuncs.com";
        this.endpoint = endpoint.isBlank() ? "https://" + host + DASHSCOPE_PATH : endpoint.strip();
        this.model = model;
        var requests = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5)).build());
        requests.setReadTimeout(Duration.ofSeconds(35));
        this.speech = RestClient.builder().requestFactory(requests).build();
    }

    @GetMapping
    Availability availability() {
        return new Availability(!apiKey.isBlank());
    }

    @PostMapping(value = "/transcribe", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Transcript transcribe(Principal principal,
            @RequestHeader(value = "X-Workspace-User", required = false) String user,
            @RequestPart("audio") MultipartFile audio) {
        if (!Long.toString(accounts.require(principal.getName()).id()).equals(user)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "会话账号已改变，请重新登录");
        }
        if (apiKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "语音转文字服务尚未配置");
        }
        if (audio.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "录音为空，请重新录制");
        if (audio.getSize() > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "录音超过 10 MB，请缩短录音");
        }
        String mime = audio.getContentType() == null ? ""
                : audio.getContentType().split(";", 2)[0].strip().toLowerCase(Locale.ROOT);
        String format = AUDIO_FORMATS.get(mime);
        if (format == null) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "当前录音格式不支持转文字");
        }

        try {
            String data = "data:" + mime + ";base64," + Base64.getEncoder().encodeToString(audio.getBytes());
            var content = Map.of("type", "input_audio", "input_audio", Map.of("data", data));
            var message = Map.of("role", "user", "content", List.of(content));
            var request = Map.of("model", model, "input", Map.of("messages", List.of(message)),
                    "parameters", Map.of("format", format));
            var response = speech.post().uri(URI.create(endpoint))
                    .headers(headers -> headers.setBearerAuth(apiKey))
                    .header("X-DashScope-SSE", "disable")
                    .accept(MediaType.APPLICATION_JSON).contentType(MediaType.APPLICATION_JSON)
                    .body(request).retrieve().body(DashScopeResponse.class);
            var transcript = response == null ? null : response.output();
            if (transcript == null || transcript.text() == null || transcript.text().isBlank()) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "没有识别到文字，请重新录音");
            }
            return new Transcript(transcript.text().strip());
        } catch (RestClientResponseException error) {
            int code = error.getStatusCode().value();
            if (code == 401 || code == 403) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "语音服务鉴权失败，请检查语音转文字密钥");
            }
            if (code == 429) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "语音服务繁忙或额度不足，请稍后再试");
            }
            if (code == 400 || code == 415 || code == 422) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "语音服务无法识别这段录音，请重新录制");
            }
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "语音转文字服务暂时不可用，请稍后再试");
        } catch (ResourceAccessException error) {
            throw new ResponseStatusException(HttpStatus.GATEWAY_TIMEOUT, "语音转文字连接中断或超时，请重试");
        } catch (RestClientException | IllegalArgumentException | IOException error) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "语音转文字服务暂时不可用，请稍后再试");
        }
    }
}
