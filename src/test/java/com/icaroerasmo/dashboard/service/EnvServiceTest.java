package com.icaroerasmo.dashboard.service;

import com.icaroerasmo.dashboard.config.DashboardProperties;
import com.icaroerasmo.dashboard.model.EnvVar;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class EnvServiceTest {

    @TempDir
    Path tempDir;

    private Path composeFile;
    private Path envFile;
    private DashboardProperties properties;
    private EnvService envService;

    @BeforeEach
    void setUp() throws Exception {
        composeFile = tempDir.resolve("compose.yaml");
        envFile = tempDir.resolve(".env");
        Files.writeString(composeFile, COMPOSE_YAML);
        Files.writeString(envFile, ENV_FILE);
        properties = new DashboardProperties();
        properties.setComposeFile(composeFile.toString());
        properties.setEnvFile(envFile.toString());
        envService = new EnvService(properties);
    }

    @Test
    void getEnvVars_resolvesRefsAndLiterals() {
        List<EnvVar> envVars = envService.getEnvVars("java-telegram-notifier");
        assertEquals(4, envVars.size());

        EnvVar tz = envVars.get(0);
        assertEquals("TZ", tz.getKey());
        assertEquals("America/Bahia", tz.getValue());
        assertNull(tz.getRef());

        EnvVar chatId = envVars.get(2);
        assertEquals("TELEGRAM_CHAT_ID", chatId.getKey());
        assertEquals("${TELEGRAM_CHAT_ID}", chatId.getValue());
        assertEquals("TELEGRAM_CHAT_ID", chatId.getRef());
        assertNull(chatId.getDefaultValue());

        EnvVar host = envVars.get(3);
        assertEquals("RABBITMQ_HOST", host.getKey());
        assertEquals("${RABBITMQ_HOST:-rabbitmq}", host.getValue());
        assertEquals("RABBITMQ_HOST", host.getRef());
        assertEquals("rabbitmq", host.getDefaultValue());
    }

    @Test
    void getGo2rtcSourceStreams_returnsLiteralReferences() throws Exception {
        writeGo2rtcCompose();

        List<java.util.Map<String, String>> streams = envService.getGo2rtcSourceStreams();

        assertEquals(2, streams.size());
        assertEquals("garagem1", streams.get(0).get("name"));
        assertEquals("ffmpeg:${GARAGEM1_CAMERA_URL}#input=rtsp/udp#async#video=copy#audio=pcma#timeout=30",
                streams.get(0).get("url"));
        assertEquals("area_de_servico", streams.get(1).get("name"));
        assertEquals("ffmpeg:${AREA_DE_SERVICO_CAMERA_URL}#input=rtsp/udp#async#video=copy#audio=pcma#timeout=30",
                streams.get(1).get("url"));
        assertFalse(streams.get(0).get("url").contains("192.168.1.16"));
        assertFalse(streams.get(1).get("url").contains("192.168.1.10"));
    }

    @Test
    void saveGo2rtcSourceStream_replacesEntryPreservingOthers() throws Exception {
        writeGo2rtcCompose();
        configureFakeComposeBinary();

        envService.saveGo2rtcSourceStream("garagem1", "ffmpeg:${GARAGEM1_CAMERA_URL}#video=h264");

        String content = Files.readString(composeFile);
        assertTrue(content.contains("garagem1: [\\x27ffmpeg:${GARAGEM1_CAMERA_URL}#video=h264\\x27]"));
        assertTrue(content.contains(
                "area_de_servico: [\\x27ffmpeg:${AREA_DE_SERVICO_CAMERA_URL}#input=rtsp/udp#async#video=copy#audio=pcma#timeout=30\\x27]"));
        assertTrue(content.contains("api:"));
        assertTrue(content.contains("rtsp:"));
        assertFalse(content.contains("admin:secret"));

        String args = Files.readString(tempDir.resolve("args.txt"));
        assertTrue(args.contains("--force-recreate"));
        assertTrue(args.contains("go2rtc"));
    }

    @Test
    void saveGo2rtcSourceStream_insertsNewEntry() throws Exception {
        writeGo2rtcCompose();
        configureFakeComposeBinary();

        envService.saveGo2rtcSourceStream("panel", "ffmpeg:${PANEL_URL}");

        List<java.util.Map<String, String>> streams = envService.getGo2rtcSourceStreams();
        assertEquals(3, streams.size());
        assertEquals("panel", streams.get(2).get("name"));
        assertEquals("ffmpeg:${PANEL_URL}", streams.get(2).get("url"));
        String content = Files.readString(composeFile);
        assertTrue(content.contains(", panel: [\\x27ffmpeg:${PANEL_URL}\\x27]"));
        assertTrue(content.contains(
                "garagem1: [\\x27ffmpeg:${GARAGEM1_CAMERA_URL}#input=rtsp/udp#async#video=copy#audio=pcma#timeout=30\\x27]"));
    }

    @Test
    void removeGo2rtcSourceStream_removesOnlyRequestedEntry() throws Exception {
        writeGo2rtcCompose();
        configureFakeComposeBinary();

        envService.removeGo2rtcSourceStream("garagem1");

        List<java.util.Map<String, String>> streams = envService.getGo2rtcSourceStreams();
        assertEquals(1, streams.size());
        assertEquals("area_de_servico", streams.get(0).get("name"));
        String content = Files.readString(composeFile);
        assertFalse(content.contains("GARAGEM1_CAMERA_URL"));
        assertTrue(content.contains(
                "area_de_servico: [\\x27ffmpeg:${AREA_DE_SERVICO_CAMERA_URL}#input=rtsp/udp#async#video=copy#audio=pcma#timeout=30\\x27]"));
        assertTrue(content.contains("api:"));
        assertTrue(content.contains("rtsp:"));

        String args = Files.readString(tempDir.resolve("args.txt"));
        assertTrue(args.contains("--force-recreate"));
        assertTrue(args.contains("go2rtc"));
    }

    private void writeGo2rtcCompose() throws Exception {
        Files.writeString(composeFile, """
                version: "3.9"

                services:
                  go2rtc:
                    image: ghcr.io/alexxit/go2rtc:latest
                    container_name: go2rtc
                    restart: unless-stopped
                    command:
                      - go2rtc
                      - -c
                      - "{api: {listen: ':1984'}, streams: {garagem1: [\\x27ffmpeg:${GARAGEM1_CAMERA_URL}#input=rtsp/udp#async#video=copy#audio=pcma#timeout=30\\x27], area_de_servico: [\\x27ffmpeg:${AREA_DE_SERVICO_CAMERA_URL}#input=rtsp/udp#async#video=copy#audio=pcma#timeout=30\\x27]}, rtsp: {listen: ':8554'}}"
                """);
        Files.writeString(envFile, """
                GARAGEM1_CAMERA_URL=rtsp://admin:secret@192.168.1.16:554/onvif1
                AREA_DE_SERVICO_CAMERA_URL=rtsp://192.168.1.10:554/stream1
                """);
    }

    private void configureFakeComposeBinary() throws Exception {
        Path fakeBin = tempDir.resolve("fakebin");
        Files.createDirectories(fakeBin);
        Path argsFile = tempDir.resolve("args.txt");
        Path fakeScript = fakeBin.resolve("docker-compose");
        Files.writeString(fakeScript, "#!/bin/bash\necho \"$@\" >> " + argsFile + "\nexit 0\n");
        fakeScript.toFile().setExecutable(true);
        properties.setPodmanComposeBinary(fakeScript.toString());
    }

    @Test
    void updateFiles_editsRefValueInEnvFile() throws Exception {
        List<EnvVar> envVars = envService.getEnvVars("java-telegram-notifier");
        envVars.get(3).setValue("rabbitmq2");
        envService.updateFiles("java-telegram-notifier", envVars);

        String envContent = Files.readString(envFile);
        assertTrue(envContent.contains("RABBITMQ_HOST=rabbitmq2"));

        String composeContent = Files.readString(composeFile);
        assertTrue(composeContent.contains("RABBITMQ_HOST: ${RABBITMQ_HOST:-rabbitmq}"));
    }

    @Test
    void updateFiles_editsLiteralValue() throws Exception {
        List<EnvVar> envVars = envService.getEnvVars("java-telegram-notifier");
        envVars.get(0).setValue("America/Sao_Paulo");
        envService.updateFiles("java-telegram-notifier", envVars);

        String composeContent = Files.readString(composeFile);
        assertTrue(composeContent.contains("TZ: America/Sao_Paulo"));
    }

    @Test
    void updateFiles_addsNewVarAsRef() throws Exception {
        List<EnvVar> envVars = envService.getEnvVars("java-telegram-notifier");
        EnvVar newVar = new EnvVar();
        newVar.setKey("FOO");
        newVar.setValue("bar");
        envVars.add(newVar);
        envService.updateFiles("java-telegram-notifier", envVars);

        String composeContent = Files.readString(composeFile);
        assertTrue(composeContent.contains("      FOO: ${FOO}"));

        String envContent = Files.readString(envFile);
        assertTrue(envContent.contains("FOO=bar"));
    }

    @Test
    void updateFiles_removesVar() throws Exception {
        List<EnvVar> envVars = envService.getEnvVars("java-telegram-notifier");
        envVars.removeIf(v -> v.getKey().equals("LANGUAGE"));
        envService.updateFiles("java-telegram-notifier", envVars);

        String composeContent = Files.readString(composeFile);
        assertFalse(composeContent.contains("LANGUAGE: pt_BR"));
    }

    @Test
    void updateFiles_addsEnvironmentBlockWhenMissing() throws Exception {
        List<EnvVar> envVars = envService.getEnvVars("java-rtsp-recorder");
        EnvVar newVar = new EnvVar();
        newVar.setKey("TZ");
        newVar.setValue("America/Bahia");
        envVars.add(newVar);
        envService.updateFiles("java-rtsp-recorder", envVars);

        String composeContent = Files.readString(composeFile);
        assertTrue(composeContent.contains("    environment:"));
        assertTrue(composeContent.contains("      TZ: ${TZ}"));
    }

    @Test
    void applyToContainer_runsPodmanCompose() throws Exception {
        Path fakeBin = tempDir.resolve("fakebin");
        Files.createDirectories(fakeBin);
        Path argsFile = tempDir.resolve("args.txt");
        Path fakeScript = fakeBin.resolve("podman-compose");
        Files.writeString(fakeScript, "#!/bin/bash\necho \"$@\" > " + argsFile + "\nexit 0\n");
        fakeScript.toFile().setExecutable(true);
        properties.setPodmanComposeBinary(fakeScript.toString());

        envService.applyToContainer("java-telegram-notifier");

        String args = Files.readString(argsFile);
        assertTrue(args.contains("-f"));
        assertTrue(args.contains(composeFile.toString()));
        assertTrue(args.contains("--force-recreate"));
        assertTrue(args.contains("java-telegram-notifier"));
    }

    @Test
    void restartService_runsPodmanComposeRestart() throws Exception {
        Path fakeBin = tempDir.resolve("fakebin");
        Files.createDirectories(fakeBin);
        Path argsFile = tempDir.resolve("args.txt");
        Path fakeScript = fakeBin.resolve("docker-compose");
        Files.writeString(fakeScript, "#!/bin/bash\necho \"$@\" > " + argsFile + "\nexit 0\n");
        fakeScript.toFile().setExecutable(true);
        properties.setPodmanComposeBinary(fakeScript.toString());

        envService.restartService("go2rtc");

        String args = Files.readString(argsFile);
        assertTrue(args.contains("-f"));
        assertTrue(args.contains(composeFile.toString()));
        assertTrue(args.contains("restart"));
        assertTrue(args.contains("go2rtc"));
    }

    @Test
    void getEnvVars_unknownServiceThrows() {
        assertThrows(IllegalArgumentException.class, () -> envService.getEnvVars("unknown-service"));
    }

    @Test
    void getGlobalEnvVars_returnsAllVarsWithSecrets() throws Exception {
        Files.writeString(envFile, """
                TELEGRAM_CHAT_ID=12345
                # secret
                TELEGRAM_BOT_TOKEN=abc123
                RABBITMQ_HOST=rabbitmq
                """);
        List<EnvVar> envVars = envService.getGlobalEnvVars();
        assertEquals(3, envVars.size());

        EnvVar chatId = envVars.get(0);
        assertEquals("TELEGRAM_CHAT_ID", chatId.getKey());
        assertEquals("12345", chatId.getValue());
        assertFalse(chatId.isSecret());

        EnvVar token = envVars.get(1);
        assertEquals("TELEGRAM_BOT_TOKEN", token.getKey());
        assertEquals("abc123", token.getValue());
        assertTrue(token.isSecret());

        EnvVar host = envVars.get(2);
        assertEquals("RABBITMQ_HOST", host.getKey());
        assertFalse(host.isSecret());
    }

    @Test
    void updateGlobalEnvVars_writesEnvAndRecreatesAffectedServices() throws Exception {
        Path fakeBin = tempDir.resolve("fakebin");
        Files.createDirectories(fakeBin);
        Path argsFile = tempDir.resolve("args.txt");
        Path fakeScript = fakeBin.resolve("docker-compose");
        Files.writeString(fakeScript, "#!/bin/bash\necho \"$@\" >> " + argsFile + "\nexit 0\n");
        fakeScript.toFile().setExecutable(true);
        properties.setPodmanComposeBinary(fakeScript.toString());

        List<EnvVar> envVars = envService.getGlobalEnvVars();
        envVars.get(0).setValue("99999");
        envVars.get(1).setValue("rabbitmq2");
        envVars.get(2).setValue("OPENCL");

        envService.updateGlobalEnvVars(envVars);

        String args = Files.readString(argsFile);
        assertTrue(args.contains("java-telegram-notifier"));
        assertTrue(args.contains("java-object-detection"));
        assertFalse(args.contains("java-rtsp-recorder"));

        String envContent = Files.readString(envFile);
        assertTrue(envContent.contains("TELEGRAM_CHAT_ID=99999"));
        assertTrue(envContent.contains("RABBITMQ_HOST=rabbitmq2"));
        assertTrue(envContent.contains("ACCELERATION_BACKEND=OPENCL"));
    }

    @Test
    void updateGlobalEnvVars_secretToggleDoesNotRecreate() throws Exception {
        Path fakeBin = tempDir.resolve("fakebin");
        Files.createDirectories(fakeBin);
        Path argsFile = tempDir.resolve("args.txt");
        Path fakeScript = fakeBin.resolve("docker-compose");
        Files.writeString(fakeScript, "#!/bin/bash\necho \"$@\" >> " + argsFile + "\nexit 0\n");
        fakeScript.toFile().setExecutable(true);
        properties.setPodmanComposeBinary(fakeScript.toString());

        List<EnvVar> envVars = envService.getGlobalEnvVars();
        envVars.get(0).setSecret(true);

        envService.updateGlobalEnvVars(envVars);

        String args = Files.exists(argsFile) ? Files.readString(argsFile) : "";
        assertTrue(args.isEmpty());

        String envContent = Files.readString(envFile);
        assertTrue(envContent.contains("# secret"));
        assertTrue(envContent.contains("TELEGRAM_CHAT_ID=12345"));
    }

    @Test
    void updateGlobalEnvVars_recreatesServiceReferencingVarInCommandBlock() throws Exception {
        Files.writeString(composeFile, """
                version: "3.9"

                services:
                  go2rtc:
                    image: ghcr.io/alexxit/go2rtc:latest
                    container_name: go2rtc
                    restart: unless-stopped
                    command:
                      - go2rtc
                      - -c
                      - "{streams: {area_de_servico: ['ffmpeg:${AREA_DE_SERVICO_CAMERA_URL}#video=copy']}}"
                  java-rtsp-recorder:
                    image: ghcr.io/icaroerasmo/java-rtsp-recorder:latest
                    container_name: java-rtsp-recorder
                    restart: unless-stopped
                """);
        Files.writeString(envFile, "AREA_DE_SERVICO_CAMERA_URL=rtsp://192.168.1.10:554/stream1\n");

        Path fakeBin = tempDir.resolve("fakebin");
        Files.createDirectories(fakeBin);
        Path argsFile = tempDir.resolve("args.txt");
        Path fakeScript = fakeBin.resolve("docker-compose");
        Files.writeString(fakeScript, "#!/bin/bash\necho \"$@\" >> " + argsFile + "\nexit 0\n");
        fakeScript.toFile().setExecutable(true);
        properties.setPodmanComposeBinary(fakeScript.toString());

        List<EnvVar> envVars = envService.getGlobalEnvVars();
        assertEquals(1, envVars.size());
        envVars.get(0).setValue("rtsp://192.168.1.100:554/stream1");

        envService.updateGlobalEnvVars(envVars);

        String args = Files.readString(argsFile);
        assertTrue(args.contains("go2rtc"));
        assertFalse(args.contains("java-rtsp-recorder"));

        String envContent = Files.readString(envFile);
        assertTrue(envContent.contains("AREA_DE_SERVICO_CAMERA_URL=rtsp://192.168.1.100:554/stream1"));
    }

    @Test
    void resolveEnvRef_resolvesVariablesAndLiterals() {
        assertEquals("http://elasticsearch:9200", envService.resolveEnvRef("http://elasticsearch:9200"));
        assertEquals("rabbitmq", envService.resolveEnvRef("${RABBITMQ_HOST}"));
        assertEquals("rabbitmq", envService.resolveEnvRef("${RABBITMQ_HOST:-localhost}"));
        assertNull(envService.resolveEnvRef("${TOTALLY_UNKNOWN_ENV_VAR_XYZ}"));
        assertEquals("fallback", envService.resolveEnvRef("${TOTALLY_UNKNOWN_ENV_VAR_XYZ:-fallback}"));
    }

    private static final String COMPOSE_YAML = """
            version: "3.9"

            services:
              java-telegram-notifier:
                image: ghcr.io/icaroerasmo/java-telegram-notifier:latest
                container_name: java-telegram-notifier
                restart: unless-stopped
                environment:
                  TZ: America/Bahia
                  LANGUAGE: pt_BR
                  TELEGRAM_CHAT_ID: ${TELEGRAM_CHAT_ID}
                  RABBITMQ_HOST: ${RABBITMQ_HOST:-rabbitmq}
                volumes:
                  - ./java-telegram-notifier/config:/app/config

              java-object-detection:
                image: ghcr.io/icaroerasmo/java-object-detection:latest
                container_name: java-object-detection
                restart: unless-stopped
                environment:
                  TZ: America/Bahia
                  OBJECT_DETECTION_ACCELERATION_BACKEND: ${ACCELERATION_BACKEND:-AUTO}

              java-rtsp-recorder:
                image: ghcr.io/icaroerasmo/java-rtsp-recorder:latest
                container_name: java-rtsp-recorder
                restart: unless-stopped
                volumes:
                  - ./java-rtsp-recorder/config:/app/config
            """;

    private static final String ENV_FILE = """
            TELEGRAM_CHAT_ID=12345
            RABBITMQ_HOST=rabbitmq
            ACCELERATION_BACKEND=CUDA
            """;
}