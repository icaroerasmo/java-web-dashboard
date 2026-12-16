package com.icaroerasmo.dashboard.controller;

import com.icaroerasmo.dashboard.config.DashboardProperties;
import com.icaroerasmo.dashboard.service.EnvService;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.log4j.Log4j2;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Log4j2
@RestController
@RequestMapping("/api/go2rtc")
@RequiredArgsConstructor
public class Go2RtcController {

    private final DashboardProperties properties;
    private final RestClient.Builder builder;
    private final EnvService envService;
    private RestClient restClient;

    @PostConstruct
    void init() {
        this.restClient = builder.build();
    }

    @GetMapping("/streams")
    public ResponseEntity<?> getStreams() {
        try {
            List<Map<String, String>> sourceStreams = envService.getGo2rtcSourceStreams();
            if (!sourceStreams.isEmpty()) {
                return ResponseEntity.ok(sourceStreams);
            }
            List<Map<String, String>> result = new ArrayList<>();
            Map<String, Map<String, Object>> streams = restClient.get()
                    .uri(properties.getGo2rtc().getBaseUrl() + "/api/streams")
                    .retrieve()
                    .body(Map.class);
            if (streams != null) {
                for (String name : streams.keySet()) {
                    Map<String, String> item = new LinkedHashMap<>();
                    item.put("name", name);
                    item.put("url", "");
                    result.add(item);
                }
            }
            return ResponseEntity.ok(result);
        } catch (Exception e) {
            log.warn("Failed to list go2rtc streams: {}", e.getMessage());
            return ResponseEntity.status(502).build();
        }
    }

    @PutMapping("/streams")
    public ResponseEntity<?> saveStream(@RequestBody Map<String, String> request) {
        String name = request.getOrDefault("name", "");
        String url = request.getOrDefault("url", "");
        if (name.isBlank() || url.isBlank()) {
            return ResponseEntity.badRequest().build();
        }
        try {
            envService.saveGo2rtcSourceStream(name, url);
            return ResponseEntity.ok().build();
        } catch (Exception e) {
            log.warn("Failed to save go2rtc stream '{}': {}", name, e.getMessage());
            return ResponseEntity.status(502).body(Map.of("error", String.valueOf(e.getMessage())));
        }
    }

    @DeleteMapping("/streams/{name}")
    public ResponseEntity<?> removeStream(@PathVariable String name) {
        try {
            envService.removeGo2rtcSourceStream(name);
            return ResponseEntity.ok().build();
        } catch (Exception e) {
            log.warn("Failed to remove go2rtc stream '{}': {}", name, e.getMessage());
            return ResponseEntity.status(502).body(Map.of("error", String.valueOf(e.getMessage())));
        }
    }

    @PostMapping("/restart")
    public ResponseEntity<?> restart() {
        try {
            envService.restartService("go2rtc");
            return ResponseEntity.ok().build();
        } catch (Exception e) {
            log.warn("Failed to restart go2rtc: {}", e.getMessage());
            return ResponseEntity.status(502).body(Map.of("error", e.getMessage()));
        }
    }
}
