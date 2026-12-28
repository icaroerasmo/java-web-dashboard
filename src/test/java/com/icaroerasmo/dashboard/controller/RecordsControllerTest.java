package com.icaroerasmo.dashboard.controller;

import com.icaroerasmo.dashboard.service.RecordsService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class RecordsControllerTest {

    private static final String FILENAME = "garagem1_2026-12-28_10-00-00.mkv";
    private static final MediaType MEDIA_TYPE = MediaType.parseMediaType("video/x-matroska");
    private static final byte[] CONTENT = "0123456789".getBytes(StandardCharsets.UTF_8);

    private RecordsService recordsService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        recordsService = mock(RecordsService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new RecordsController(recordsService)).build();
    }

    @Test
    void deveServirStreamCompletoComContentLength() throws Exception {
        when(recordsService.openRecordStream(FILENAME, null)).thenReturn(
                recordStream(HttpStatus.OK, CONTENT.length, null, "bytes", CONTENT));

        mockMvc.perform(get("/api/records/{filename}/stream", FILENAME))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCEPT_RANGES, "bytes"))
                .andExpect(header().string(HttpHeaders.CONTENT_LENGTH, String.valueOf(CONTENT.length)))
                .andExpect(content().contentType(MEDIA_TYPE))
                .andExpect(content().bytes(CONTENT));
    }

    @Test
    void deveEncaminharRangeEDevolverTrechoExato() throws Exception {
        byte[] slice = "56789".getBytes(StandardCharsets.UTF_8);
        when(recordsService.openRecordStream(FILENAME, "bytes=5-9")).thenReturn(
                recordStream(HttpStatus.PARTIAL_CONTENT, slice.length, "bytes 5-9/10", "bytes", slice));

        mockMvc.perform(get("/api/records/{filename}/stream", FILENAME)
                        .header(HttpHeaders.RANGE, "bytes=5-9"))
                .andExpect(status().isPartialContent())
                .andExpect(header().string(HttpHeaders.ACCEPT_RANGES, "bytes"))
                .andExpect(header().string(HttpHeaders.CONTENT_RANGE, "bytes 5-9/10"))
                .andExpect(header().string(HttpHeaders.CONTENT_LENGTH, String.valueOf(slice.length)))
                .andExpect(content().bytes(slice));
    }

    @Test
    void deveDevolverBadGatewayQuandoRecorderFalha() throws Exception {
        when(recordsService.openRecordStream(FILENAME, null))
                .thenThrow(new IOException("Recorder returned 404 for " + FILENAME));

        mockMvc.perform(get("/api/records/{filename}/stream", FILENAME))
                .andExpect(status().isBadGateway());
    }

    @Test
    void devePropagarRangeNaoSatisfatorioSemCorpo() throws Exception {
        when(recordsService.openRecordStream(FILENAME, "bytes=100-")).thenReturn(
                new RecordsService.RecordStream(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE, MEDIA_TYPE, -1,
                        "bytes */100", "bytes", InputStream.nullInputStream()));

        mockMvc.perform(get("/api/records/{filename}/stream", FILENAME)
                        .header(HttpHeaders.RANGE, "bytes=100-"))
                .andExpect(status().isRequestedRangeNotSatisfiable())
                .andExpect(header().string(HttpHeaders.ACCEPT_RANGES, "bytes"))
                .andExpect(header().string(HttpHeaders.CONTENT_RANGE, "bytes */100"))
                .andExpect(content().string(""));
    }

    @Test
    void devePropagarNotFoundQuandoArquivoNaoExiste() throws Exception {
        when(recordsService.openRecordStream(FILENAME, null)).thenReturn(
                new RecordsService.RecordStream(HttpStatus.NOT_FOUND, MEDIA_TYPE, -1, null, null,
                        InputStream.nullInputStream()));

        mockMvc.perform(get("/api/records/{filename}/stream", FILENAME))
                .andExpect(status().isNotFound())
                .andExpect(content().string(""));
    }

    @Test
    void deveBaixarArquivoComContentDisposition() throws Exception {
        when(recordsService.openRecordStream(FILENAME, null)).thenReturn(
                recordStream(HttpStatus.OK, CONTENT.length, null, "bytes", CONTENT));

        mockMvc.perform(get("/api/records/{filename}/download", FILENAME))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, containsString("attachment")))
                .andExpect(header().string(HttpHeaders.CONTENT_LENGTH, String.valueOf(CONTENT.length)))
                .andExpect(content().bytes(CONTENT));
    }

    private static RecordsService.RecordStream recordStream(HttpStatus status, long contentLength,
                                                            String contentRange, String acceptRanges, byte[] body) {
        return new RecordsService.RecordStream(status, MEDIA_TYPE, contentLength, contentRange, acceptRanges,
                new ByteArrayInputStream(body));
    }
}
