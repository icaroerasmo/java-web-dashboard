package com.icaroerasmo.dashboard.controller;

import com.icaroerasmo.dashboard.dto.RecordsPage;
import com.icaroerasmo.dashboard.service.RecordsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.log4j.Log4j2;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

/**
 * Browses recorded camera videos (backed by the Elasticsearch {@code records}
 * index) and streams a single recording for playback. Listing/population data
 * comes from the recorder, which owns the rclone/Drive/local storage.
 */
@RestController
@RequestMapping("/api/records")
@RequiredArgsConstructor
@Log4j2
public class RecordsController {

    private final RecordsService recordsService;

    /** Triggers the Elasticsearch population of video records (local + Google Drive). */
    @PostMapping("/populate")
    public ResponseEntity<Map<String, Object>> populate() {
        int indexed = recordsService.populate();
        if (indexed < 0) {
            return ResponseEntity.status(502).body(Map.of("error", "Population failed or already running"));
        }
        return ResponseEntity.ok(Map.of("indexed", indexed));
    }

    /** Distinct camera names present in the index. */
    @GetMapping("/cameras")
    public List<String> cameras() {
        return recordsService.listCameras();
    }

    /** Cursor-based page of recordings, newest first. */
    @GetMapping
    public RecordsPage list(@RequestParam(required = false) String camera,
                            @RequestParam(required = false) String date,
                            @RequestParam(required = false) String hour,
                            @RequestParam(defaultValue = "100") int limit,
                            @RequestParam(required = false) String cursor) {
        return recordsService.search(camera, date, hour, limit, cursor);
    }

    /** Video thumbnail (proxied to the recorder, which extracts it via ffmpeg). */
    @GetMapping("/{filename}/thumbnail")
    public ResponseEntity<byte[]> thumbnail(@PathVariable String filename) {
        try {
            byte[] thumb = recordsService.fetchThumbnail(filename);
            if (thumb == null) {
                return ResponseEntity.notFound().build();
            }
            return ResponseEntity.ok()
                    .contentType(MediaType.IMAGE_JPEG)
                    .header(HttpHeaders.CACHE_CONTROL, "public, max-age=86400")
                    .body(thumb);
        } catch (Exception e) {
            return ResponseEntity.notFound().build();
        }
    }

    /**
     * Streams a single recording (proxied to the recorder, which handles local/Drive).
     * The response is written synchronously so playback is not cut off by the
     * servlet async timeout, and {@code Range} requests are honoured upstream so
     * the browser can seek within the recording.
     */
    @GetMapping("/{filename}/stream")
    public ResponseEntity<InputStreamResource> stream(@PathVariable String filename,
                                                      @RequestHeader(value = HttpHeaders.RANGE, required = false) String range) {
        try {
            return streamResponse(recordsService.openRecordStream(filename, range), null);
        } catch (Exception e) {
            log.warn("Failed to stream {}: {}", filename, e.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        }
    }

    /**
     * Downloads a single recording. Same proxied stream as {@link #stream(String, String)},
     * but with a {@code Content-Disposition: attachment} header so the browser saves
     * the file instead of playing it inline.
     */
    @GetMapping("/{filename}/download")
    public ResponseEntity<InputStreamResource> download(@PathVariable String filename) {
        try {
            ContentDisposition disposition = ContentDisposition.attachment()
                    .filename(filename, StandardCharsets.UTF_8)
                    .build();
            return streamResponse(recordsService.openRecordStream(filename, null), disposition);
        } catch (Exception e) {
            log.warn("Failed to download {}: {}", filename, e.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        }
    }

    private static ResponseEntity<InputStreamResource> streamResponse(RecordsService.RecordStream stream,
                                                                     ContentDisposition disposition) {
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(stream.status())
                .contentType(stream.mediaType())
                .header(HttpHeaders.ACCEPT_RANGES, acceptRanges(stream));
        if (stream.contentRange() != null) {
            builder.header(HttpHeaders.CONTENT_RANGE, stream.contentRange());
        }
        if (stream.status().isError()) {
            return builder.build();
        }
        if (stream.contentLength() >= 0) {
            builder.contentLength(stream.contentLength());
        }
        if (disposition != null) {
            builder.header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString());
        }
        return builder.body(new InputStreamResource(stream.body()));
    }

    private static String acceptRanges(RecordsService.RecordStream stream) {
        String acceptRanges = stream.acceptRanges();
        return (acceptRanges != null && !acceptRanges.isBlank()) ? acceptRanges : "bytes";
    }
}
