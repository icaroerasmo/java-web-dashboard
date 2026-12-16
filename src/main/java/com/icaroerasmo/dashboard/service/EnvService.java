package com.icaroerasmo.dashboard.service;

import com.icaroerasmo.dashboard.config.DashboardProperties;
import com.icaroerasmo.dashboard.model.EnvVar;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class EnvService {

    private static final Pattern REF_PATTERN = Pattern.compile("^\\$\\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\\}$");
    private static final Pattern ENV_ENTRY_PATTERN = Pattern.compile("^      ([A-Za-z_][A-Za-z0-9_]*):\\s*(.*)$");
    private static final Pattern ENV_FILE_LINE_PATTERN = Pattern.compile("^([A-Za-z_][A-Za-z0-9_]*)=(.*)$");
    private static final String SECRET_MARKER = "# secret";
    private static final String GO2RTC_SERVICE = "go2rtc";
    private static final String STREAM_QUOTE = "\\x27";

    private final DashboardProperties properties;

    public List<EnvVar> getEnvVars(String moduleName) {
        Path composeFile = Path.of(properties.getComposeFile());
        Map<String, EnvVar> envValues = readEnvFile(Path.of(properties.getEnvFile()));
        Map<String, String> serviceEnv = readServiceEnvironment(composeFile, moduleName);
        List<EnvVar> result = new ArrayList<>();
        for (Map.Entry<String, String> entry : serviceEnv.entrySet()) {
            EnvVar envVar = parseEnvEntry(entry.getKey(), entry.getValue());
            if (envVar.getRef() != null) {
                EnvVar stored = envValues.get(envVar.getRef());
                envVar.setValue(toComposeValue(envVar));
                envVar.setSecret(stored != null && stored.isSecret());
            }
            result.add(envVar);
        }
        return result;
    }

    public List<Map<String, String>> getGo2rtcSourceStreams() {
        List<String> lines = readLines(Path.of(properties.getComposeFile()));
        List<Map<String, String>> result = new ArrayList<>();
        for (StreamSegment segment : readGo2rtcStreams(lines)) {
            Map<String, String> item = new LinkedHashMap<>();
            item.put("name", segment.name());
            item.put("url", parseStreamUrl(segment.raw()));
            result.add(item);
        }
        return result;
    }

    public void saveGo2rtcSourceStream(String name, String url) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("Stream name is required");
        }
        if (url == null || url.isBlank()) {
            throw new IllegalArgumentException("Stream url is required");
        }
        Path composeFile = Path.of(properties.getComposeFile());
        List<String> lines = readLines(composeFile);
        int lineIndex = findGo2rtcStreamsLine(lines);
        if (lineIndex < 0) {
            throw new IllegalArgumentException("go2rtc streams block not found in compose file");
        }
        String line = lines.get(lineIndex);
        int open = line.indexOf('{', line.indexOf("streams:"));
        int close = findMatchingBrace(line, open);
        if (open < 0 || close < 0) {
            throw new IllegalStateException("Malformed go2rtc streams block in compose file");
        }
        String content = line.substring(open + 1, close);
        List<StreamSegment> segments = splitStreamSegments(content);
        String quote = detectQuote(segments);
        boolean bracketDefault = segments.isEmpty() || detectListValues(segments);
        List<String> parts = new ArrayList<>();
        boolean replaced = false;
        for (StreamSegment segment : segments) {
            if (name.equals(segment.name())) {
                parts.add(name + ": " + formatStreamValue(url, quote, isListValue(segment.raw())));
                replaced = true;
            } else {
                parts.add(segment.raw());
            }
        }
        if (!replaced) {
            parts.add(name + ": " + formatStreamValue(url, quote, bracketDefault));
        }
        lines.set(lineIndex, line.substring(0, open + 1) + joinStreamParts(content, parts) + line.substring(close));
        writeLines(composeFile, lines);
        applyToContainer(GO2RTC_SERVICE);
    }

    public void removeGo2rtcSourceStream(String name) {
        Path composeFile = Path.of(properties.getComposeFile());
        List<String> lines = readLines(composeFile);
        int lineIndex = findGo2rtcStreamsLine(lines);
        if (lineIndex < 0) {
            throw new IllegalArgumentException("go2rtc streams block not found in compose file");
        }
        String line = lines.get(lineIndex);
        int open = line.indexOf('{', line.indexOf("streams:"));
        int close = findMatchingBrace(line, open);
        if (open < 0 || close < 0) {
            throw new IllegalStateException("Malformed go2rtc streams block in compose file");
        }
        String content = line.substring(open + 1, close);
        List<String> parts = new ArrayList<>();
        for (StreamSegment segment : splitStreamSegments(content)) {
            if (!name.equals(segment.name())) {
                parts.add(segment.raw());
            }
        }
        lines.set(lineIndex, line.substring(0, open + 1) + joinStreamParts(content, parts) + line.substring(close));
        writeLines(composeFile, lines);
        applyToContainer(GO2RTC_SERVICE);
    }

    private List<StreamSegment> readGo2rtcStreams(List<String> lines) {
        int lineIndex = findGo2rtcStreamsLine(lines);
        if (lineIndex < 0) {
            return List.of();
        }
        String line = lines.get(lineIndex);
        int open = line.indexOf('{', line.indexOf("streams:"));
        int close = findMatchingBrace(line, open);
        if (open < 0 || close < 0) {
            return List.of();
        }
        return splitStreamSegments(line.substring(open + 1, close));
    }

    private int findGo2rtcStreamsLine(List<String> lines) {
        int serviceStart = findServiceStart(lines, GO2RTC_SERVICE);
        if (serviceStart < 0) {
            return -1;
        }
        int serviceEnd = findServiceEnd(lines, serviceStart);
        for (int i = serviceStart; i <= serviceEnd; i++) {
            if (lines.get(i).contains("streams:")) {
                return i;
            }
        }
        return -1;
    }

    private int findMatchingBrace(String line, int open) {
        if (open < 0) {
            return -1;
        }
        int depth = 0;
        for (int i = open; i < line.length(); i++) {
            char c = line.charAt(i);
            if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) {
                    return i;
                }
            }
        }
        return -1;
    }

    private List<StreamSegment> splitStreamSegments(String content) {
        List<StreamSegment> segments = new ArrayList<>();
        int depth = 0;
        boolean inQuote = false;
        int start = 0;
        int i = 0;
        while (i < content.length()) {
            if (content.startsWith(STREAM_QUOTE, i)) {
                inQuote = !inQuote;
                i += STREAM_QUOTE.length();
                continue;
            }
            char c = content.charAt(i);
            if (c == '\'') {
                inQuote = !inQuote;
                i++;
                continue;
            }
            if (!inQuote) {
                if (c == '{' || c == '[' || c == '(') {
                    depth++;
                } else if (c == '}' || c == ']' || c == ')') {
                    depth--;
                } else if (c == ',' && depth == 0) {
                    addStreamSegment(segments, content.substring(start, i));
                    start = i + 1;
                }
            }
            i++;
        }
        addStreamSegment(segments, content.substring(start));
        return segments;
    }

    private void addStreamSegment(List<StreamSegment> segments, String raw) {
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return;
        }
        int colon = trimmed.indexOf(':');
        if (colon <= 0) {
            return;
        }
        segments.add(new StreamSegment(trimmed, trimmed.substring(0, colon).trim()));
    }

    private String parseStreamUrl(String raw) {
        int colon = raw.indexOf(':');
        if (colon < 0) {
            return "";
        }
        String value = raw.substring(colon + 1).trim();
        if (isListValue(raw)) {
            value = value.substring(1, value.length() - 1).trim();
        }
        if (value.startsWith(STREAM_QUOTE) && value.endsWith(STREAM_QUOTE)
                && value.length() >= STREAM_QUOTE.length() * 2) {
            return value.substring(STREAM_QUOTE.length(), value.length() - STREAM_QUOTE.length());
        }
        if (value.length() >= 2 && value.startsWith("'") && value.endsWith("'")) {
            return value.substring(1, value.length() - 1);
        }
        return value;
    }

    private boolean isListValue(String raw) {
        int colon = raw.indexOf(':');
        if (colon < 0) {
            return false;
        }
        String value = raw.substring(colon + 1).trim();
        return value.startsWith("[") && value.endsWith("]");
    }

    private boolean detectListValues(List<StreamSegment> segments) {
        for (StreamSegment segment : segments) {
            if (isListValue(segment.raw())) {
                return true;
            }
        }
        return false;
    }

    private String formatStreamValue(String url, String quote, boolean listValue) {
        String quoted = quote + url + quote;
        return listValue ? "[" + quoted + "]" : quoted;
    }

    private String detectQuote(List<StreamSegment> segments) {
        for (StreamSegment segment : segments) {
            if (segment.raw().contains(STREAM_QUOTE)) {
                return STREAM_QUOTE;
            }
            if (segment.raw().contains("'")) {
                return "'";
            }
        }
        return STREAM_QUOTE;
    }

    private String joinStreamParts(String content, List<String> parts) {
        int leadingEnd = 0;
        while (leadingEnd < content.length() && Character.isWhitespace(content.charAt(leadingEnd))) {
            leadingEnd++;
        }
        int trailingStart = content.length();
        while (trailingStart > leadingEnd && Character.isWhitespace(content.charAt(trailingStart - 1))) {
            trailingStart--;
        }
        String leading = content.substring(0, leadingEnd);
        String trailing = content.substring(trailingStart);
        if (parts.isEmpty()) {
            return "";
        }
        return leading + String.join(", ", parts) + trailing;
    }

    private record StreamSegment(String raw, String name) {
    }

    public List<EnvVar> getGlobalEnvVars() {
        return new ArrayList<>(readEnvFile(Path.of(properties.getEnvFile())).values());
    }

    public String getEnvValue(String key) {
        Map<String, EnvVar> envValues = readEnvFile(Path.of(properties.getEnvFile()));
        EnvVar stored = envValues.get(key);
        return stored != null ? stored.getValue() : null;
    }

    /**
     * Resolves a config value that may be a variable reference ({@code ${VAR}} or
     * {@code ${VAR:-default}}). The variable is looked up first in the {@code .env}
     * file, then in the process environment. Literal values (no reference) are
     * returned unchanged. Returns {@code null} when the reference cannot be resolved
     * and has no default — callers should then reject the value instead of writing a
     * broken literal reference into {@code .env}.
     */
    public String resolveEnvRef(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        Matcher matcher = REF_PATTERN.matcher(trimmed);
        if (!matcher.matches()) {
            return trimmed;
        }
        String key = matcher.group(1);
        String defaultValue = matcher.group(2);
        String resolved = getEnvValue(key);
        if (resolved == null || resolved.isBlank()) {
            resolved = System.getenv(key);
        }
        if (resolved == null || resolved.isBlank()) {
            return defaultValue;
        }
        return resolved;
    }

    public void updateEnvKeys(Map<String, String> updates) {
        Path envFile = Path.of(properties.getEnvFile());
        Map<String, EnvVar> current = readEnvFile(envFile);
        Set<String> changedKeys = new HashSet<>();
        for (Map.Entry<String, String> entry : updates.entrySet()) {
            String key = entry.getKey();
            if (key == null || key.isBlank()) {
                continue;
            }
            String newValue = entry.getValue() != null ? entry.getValue() : "";
            EnvVar old = current.get(key);
            if (old == null || !Objects.equals(old.getValue(), newValue)) {
                changedKeys.add(key);
            }
            EnvVar stored = new EnvVar();
            stored.setKey(key);
            stored.setValue(newValue);
            stored.setSecret(old != null && old.isSecret());
            current.put(key, stored);
        }
        writeEnvFile(envFile, current);
        for (String service : findServicesReferencing(changedKeys)) {
            applyToContainer(service);
        }
    }

    public void updateEnvVars(String moduleName, List<EnvVar> envVars) {
        updateFiles(moduleName, envVars);
        applyToContainer(moduleName);
    }

    public void updateGlobalEnvVars(List<EnvVar> envVars) {
        Path envFile = Path.of(properties.getEnvFile());
        Map<String, EnvVar> current = readEnvFile(envFile);

        Map<String, EnvVar> next = new LinkedHashMap<>();
        for (EnvVar envVar : envVars) {
            if (envVar.getKey() == null || envVar.getKey().isBlank()) {
                continue;
            }
            EnvVar stored = new EnvVar();
            stored.setKey(envVar.getKey());
            stored.setValue(envVar.getValue() != null ? envVar.getValue() : "");
            stored.setSecret(envVar.isSecret());
            next.put(stored.getKey(), stored);
        }

        Set<String> changedKeys = new HashSet<>();
        for (Map.Entry<String, EnvVar> entry : next.entrySet()) {
            EnvVar old = current.get(entry.getKey());
            if (old == null || !Objects.equals(old.getValue(), entry.getValue().getValue())) {
                changedKeys.add(entry.getKey());
            }
        }
        for (String key : current.keySet()) {
            if (!next.containsKey(key)) {
                changedKeys.add(key);
            }
        }

        writeEnvFile(envFile, next);

        for (String service : findServicesReferencing(changedKeys)) {
            applyToContainer(service);
        }
    }

    void updateFiles(String moduleName, List<EnvVar> envVars) {
        Path composeFile = Path.of(properties.getComposeFile());
        Path envFile = Path.of(properties.getEnvFile());
        Map<String, EnvVar> envValues = readEnvFile(envFile);
        List<String> composeLines = readLines(composeFile);

        Map<String, String> currentEnv = readServiceEnvironment(composeFile, moduleName);

        for (EnvVar envVar : envVars) {
            if (envVar.getKey() == null || envVar.getKey().isBlank()) {
                continue;
            }
            boolean isNew = !currentEnv.containsKey(envVar.getKey());
            if (isNew) {
                envVar.setRef(envVar.getKey());
                envVar.setDefaultValue(null);
                EnvVar stored = new EnvVar();
                stored.setKey(envVar.getKey());
                stored.setValue(envVar.getValue() != null ? envVar.getValue() : "");
                stored.setSecret(envVar.isSecret());
                envValues.put(envVar.getKey(), stored);
            } else if (envVar.getRef() != null && envVar.getValue() != null) {
                if (Objects.equals(envVar.getValue(), toComposeValue(envVar))) {
                    continue;
                }
                EnvVar stored = envValues.get(envVar.getRef());
                if (stored == null) {
                    stored = new EnvVar();
                    stored.setKey(envVar.getRef());
                    envValues.put(envVar.getRef(), stored);
                }
                stored.setValue(envVar.getValue());
                stored.setSecret(envVar.isSecret());
            }
        }

        writeEnvFile(envFile, envValues);
        writeLines(composeFile, updateComposeEnvironment(composeLines, moduleName, envVars));
    }

    void applyToContainer(String moduleName) {
        Path composeFile = Path.of(properties.getComposeFile());
        Path composeDir = composeFile.getParent();
        try {
            ProcessBuilder pb = new ProcessBuilder(
                    properties.getPodmanComposeBinary(), "-f", composeFile.toString(),
                    "up", "-d", "--force-recreate", moduleName);
            pb.directory(composeDir.toFile());
            pb.redirectErrorStream(true);
            Process process = pb.start();
            String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            int exitCode = process.waitFor();
            if (exitCode != 0) {
                throw new IllegalStateException("podman compose failed (exit " + exitCode + "): " + output);
            }
        } catch (IOException e) {
            throw new IllegalStateException("Failed to run podman compose: " + e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while running podman compose", e);
        }
    }

    public void restartService(String serviceName) {
        Path composeFile = Path.of(properties.getComposeFile());
        Path composeDir = composeFile.getParent();
        try {
            ProcessBuilder pb = new ProcessBuilder(
                    properties.getPodmanComposeBinary(), "-f", composeFile.toString(),
                    "restart", serviceName);
            pb.directory(composeDir.toFile());
            pb.redirectErrorStream(true);
            Process process = pb.start();
            String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            int exitCode = process.waitFor();
            if (exitCode != 0) {
                throw new IllegalStateException("podman compose restart failed (exit " + exitCode + "): " + output);
            }
        } catch (IOException e) {
            throw new IllegalStateException("Failed to run podman compose restart: " + e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while running podman compose restart", e);
        }
    }

    private Set<String> findServicesReferencing(Set<String> keys) {
        if (keys.isEmpty()) {
            return Set.of();
        }
        Path composeFile = Path.of(properties.getComposeFile());
        List<String> lines = readLines(composeFile);
        Set<String> result = new HashSet<>();
        int i = 0;
        while (i < lines.size()) {
            String line = lines.get(i);
            if (line.matches("^  [A-Za-z0-9_-]+:$")) {
                int serviceStart = i;
                int serviceEnd = findServiceEnd(lines, serviceStart);
                String serviceName = line.trim().substring(0, line.trim().length() - 1);
                for (int j = serviceStart + 1; j <= serviceEnd; j++) {
                    String rawLine = lines.get(j);
                    for (String key : keys) {
                        if (rawLine.contains("${" + key + "}") || rawLine.contains("${" + key + ":")) {
                            result.add(serviceName);
                            break;
                        }
                    }
                }
                i = serviceEnd + 1;
            } else {
                i++;
            }
        }
        return result;
    }

    private Map<String, String> readServiceEnvironment(Path composeFile, String moduleName) {
        List<String> lines = readLines(composeFile);
        int serviceStart = findServiceStart(lines, moduleName);
        if (serviceStart < 0) {
            throw new IllegalArgumentException("Service not found in compose file: " + moduleName);
        }
        int serviceEnd = findServiceEnd(lines, serviceStart);
        int envBlockStart = findEnvironmentBlockStart(lines, serviceStart, serviceEnd);
        return readServiceEnvironment(lines, serviceStart, serviceEnd, envBlockStart);
    }

    private Map<String, String> readServiceEnvironment(List<String> lines, int serviceStart, int serviceEnd, int envBlockStart) {
        Map<String, String> result = new LinkedHashMap<>();
        if (envBlockStart < 0) {
            return result;
        }
        for (int i = envBlockStart + 1; i < serviceEnd; i++) {
            Matcher matcher = ENV_ENTRY_PATTERN.matcher(lines.get(i));
            if (matcher.matches()) {
                result.put(matcher.group(1), matcher.group(2));
            } else if (!lines.get(i).isBlank() && !lines.get(i).startsWith("      ")) {
                break;
            }
        }
        return result;
    }

    private List<String> updateComposeEnvironment(List<String> lines, String moduleName, List<EnvVar> envVars) {
        int serviceStart = findServiceStart(lines, moduleName);
        if (serviceStart < 0) {
            throw new IllegalArgumentException("Service not found in compose file: " + moduleName);
        }
        int serviceEnd = findServiceEnd(lines, serviceStart);
        int envBlockStart = findEnvironmentBlockStart(lines, serviceStart, serviceEnd);

        List<String> newEntries = new ArrayList<>();
        for (EnvVar envVar : envVars) {
            if (envVar.getKey() == null || envVar.getKey().isBlank()) {
                continue;
            }
            newEntries.add("      " + envVar.getKey() + ": " + toComposeValue(envVar));
        }

        List<String> result = new ArrayList<>(lines);
        if (envBlockStart >= 0) {
            int envBlockEnd = envBlockStart + 1;
            while (envBlockEnd < result.size() && ENV_ENTRY_PATTERN.matcher(result.get(envBlockEnd)).matches()) {
                envBlockEnd++;
            }
            result.subList(envBlockStart + 1, envBlockEnd).clear();
            result.addAll(envBlockStart + 1, newEntries);
        } else {
            List<String> block = new ArrayList<>();
            block.add("    environment:");
            block.addAll(newEntries);
            result.addAll(serviceEnd + 1, block);
        }
        return result;
    }

    private String toComposeValue(EnvVar envVar) {
        if (envVar.getRef() != null) {
            if (envVar.getDefaultValue() != null) {
                return "${" + envVar.getRef() + ":-" + envVar.getDefaultValue() + "}";
            }
            return "${" + envVar.getRef() + "}";
        }
        return envVar.getValue() != null ? envVar.getValue() : "";
    }

    private EnvVar parseEnvEntry(String key, String rawValue) {
        EnvVar envVar = new EnvVar();
        envVar.setKey(key);
        Matcher matcher = REF_PATTERN.matcher(rawValue.trim());
        if (matcher.matches()) {
            envVar.setRef(matcher.group(1));
            envVar.setDefaultValue(matcher.group(2));
        } else {
            envVar.setValue(rawValue.trim());
        }
        return envVar;
    }

    private int findServiceStart(List<String> lines, String moduleName) {
        String target = "  " + moduleName + ":";
        for (int i = 0; i < lines.size(); i++) {
            if (lines.get(i).equals(target)) {
                return i;
            }
        }
        return -1;
    }

    private int findServiceEnd(List<String> lines, int serviceStart) {
        for (int i = serviceStart + 1; i < lines.size(); i++) {
            String line = lines.get(i);
            if (!line.isBlank() && !line.startsWith(" ") && !line.startsWith("\t")) {
                return i - 1;
            }
            if (line.startsWith("  ") && !line.startsWith("    ") && !line.isBlank()) {
                return i - 1;
            }
        }
        return lines.size() - 1;
    }

    private int findEnvironmentBlockStart(List<String> lines, int serviceStart, int serviceEnd) {
        for (int i = serviceStart; i <= serviceEnd; i++) {
            if (lines.get(i).equals("    environment:")) {
                return i;
            }
        }
        return -1;
    }

    private Map<String, EnvVar> readEnvFile(Path envFile) {
        Map<String, EnvVar> result = new LinkedHashMap<>();
        if (!Files.exists(envFile)) {
            return result;
        }
        boolean pendingSecret = false;
        for (String line : readLines(envFile)) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            if (trimmed.startsWith("#")) {
                if (trimmed.equals(SECRET_MARKER)) {
                    pendingSecret = true;
                }
                continue;
            }
            Matcher matcher = ENV_FILE_LINE_PATTERN.matcher(trimmed);
            if (matcher.matches()) {
                EnvVar envVar = new EnvVar();
                envVar.setKey(matcher.group(1));
                envVar.setValue(unquote(matcher.group(2)));
                envVar.setSecret(pendingSecret);
                result.put(envVar.getKey(), envVar);
            }
            pendingSecret = false;
        }
        return result;
    }

    private void writeEnvFile(Path envFile, Map<String, EnvVar> envValues) {
        List<String> lines = new ArrayList<>();
        for (EnvVar envVar : envValues.values()) {
            if (envVar.isSecret()) {
                lines.add(SECRET_MARKER);
            }
            lines.add(envVar.getKey() + "=" + quote(envVar.getValue()));
        }
        writeLines(envFile, lines);
    }

    private String unquote(String value) {
        if (value.length() >= 2) {
            char first = value.charAt(0);
            char last = value.charAt(value.length() - 1);
            if ((first == '"' && last == '"') || (first == '\'' && last == '\'')) {
                return value.substring(1, value.length() - 1);
            }
        }
        return value;
    }

    private String quote(String value) {
        if (value == null) {
            return "";
        }
        if (value.matches(".*[\\s#].*") || value.isEmpty()) {
            return "\"" + value + "\"";
        }
        return value;
    }

    private List<String> readLines(Path path) {
        try {
            return Files.readAllLines(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException("Failed to read file: " + path, e);
        }
    }

    private void writeLines(Path path, List<String> lines) {
        try {
            Files.write(path, lines, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException("Failed to write file: " + path, e);
        }
    }
}