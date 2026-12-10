package com.ang.Backend.domain.document.service;

import com.ang.Backend.domain.document.entity.DocumentEntity;
import com.ang.Backend.domain.document.repository.DocumentRepository;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;

@Slf4j
@Component
@ConditionalOnProperty(name = "rag.enabled", havingValue = "true")
public class KnowledgeIndex {
    private static final String COLLECTION = "/collections/aip_documents_bgem3_v1";
    private final DocumentRepository documents;
    private final RestClient embeddings;
    private final RestClient vectors;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private long cursor;
    private String cleanupOffset;
    private boolean initialized;

    public KnowledgeIndex(DocumentRepository documents, @Value("${rag.embed.url}") String embedUrl,
                          @Value("${rag.qdrant.url:http://qdrant:6333}") String vectorUrl) {
        this.documents = documents;
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(4));
        factory.setReadTimeout(Duration.ofSeconds(45));
        this.embeddings = RestClient.builder().baseUrl(embedUrl).requestFactory(factory).build();
        this.vectors = RestClient.builder().baseUrl(vectorUrl).requestFactory(factory).build();
    }

    @PostConstruct
    void start() { worker.scheduleWithFixedDelay(this::tick, 0, 2, TimeUnit.SECONDS); }

    @PreDestroy
    void stop() { worker.shutdownNow(); }

    private void tick() {
        try {
            if (!initialized) {
                try {
                    vectors.get().uri(COLLECTION).retrieve().toBodilessEntity();
                } catch (HttpClientErrorException.NotFound missing) {
                    vectors.put().uri(COLLECTION).body(Map.of("vectors", Map.of("size", 1024, "distance", "Cosine")))
                            .retrieve().toBodilessEntity();
                }
                initialized = true;
            }
            var next = documents.findFirstByDocIdGreaterThanAndDeletedAtIsNullOrderByDocIdAsc(cursor);
            if (next.isEmpty()) {
                cursor = 0;
                cleanPage();
            } else {
                var doc = next.get();
                cursor = doc.getDocId();
                index(doc);
            }
        } catch (RuntimeException ex) {
            if (ex instanceof HttpClientErrorException.NotFound) initialized = false;
            log.warn("Document index synchronization failed ({})", ex.getClass().getSimpleName());
        }
    }

    static String revision(DocumentEntity doc) {
        return doc.getDocId() + "/" + doc.getUpdatedAt();
    }

    private static String pointId(String revision, int offset) {
        return UUID.nameUUIDFromBytes((revision + "/" + offset).getBytes(StandardCharsets.UTF_8)).toString();
    }

    private JsonNode embed(List<String> texts) {
        var result = embeddings.post().uri("/api/embed")
                .body(Map.of("model", "bge-m3", "input", texts, "truncate", false))
                .retrieve().body(JsonNode.class);
        var rows = Objects.requireNonNull(result).path("embeddings");
        if (rows.size() != texts.size()) throw new IllegalStateException("Invalid embedding count");
        for (var row : rows) if (row.size() != 1024) throw new IllegalStateException("Invalid vector dimension");
        return rows;
    }

    private JsonNode post(String suffix, Object body) {
        return Objects.requireNonNull(vectors.post().uri(COLLECTION + suffix).body(body)
                .retrieve().body(JsonNode.class)).path("result");
    }

    private void index(DocumentRepository.SearchVersion row) {
        long id = row.getDocId();
        String version = id + "/" + row.getUpdatedAt();
        var first = post("/points", Map.of("ids", List.of(pointId(version, 0)), "with_payload", true));
        if (!first.isEmpty() && version.equals(first.get(0).path("payload").path("revision").asText())) return;
        var doc = documents.findById(id).orElse(null);
        if (doc == null || doc.getDeletedAt() != null || !revision(doc).equals(version)) return;
        var body = doc.getOriginalContent();
        if (body == null || body.isBlank()) return;
        // Write offset zero last. A partial update can be retried after a restart.
        for (int last = (body.length() - 1) / 900; last >= 0;) {
            var texts = new ArrayList<String>();
            var points = new ArrayList<Map<String,Object>>();
            for (int i = 0; i < 8 && last >= 0; i++, last--) {
                int start = last * 900;
                int end = (int)Math.min((long)start + 1024, body.length());
                texts.add(body.substring(start, end));
                var payload = Map.of("docId", id, "revision", version, "start", start, "end", end);
                var point = new HashMap<String,Object>();
                point.put("id", pointId(version, start));
                point.put("payload", payload);
                points.add(point);
            }
            var rows = embed(texts);
            for (int i = 0; i < points.size(); i++) points.get(i).put("vector", rows.get(i));
            vectors.put().uri(COLLECTION + "/points?wait=true").body(Map.of("points", points))
                    .retrieve().toBodilessEntity();
        }
    }

    // Remove orphaned chunks, including points left after permanent deletion or shortening.
    private void cleanPage() {
        var request = new HashMap<String,Object>();
        request.put("limit", 128);
        request.put("with_payload", true);
        if (cleanupOffset != null) request.put("offset", cleanupOffset);
        var page = post("/points/scroll", request);
        var ids = new HashSet<Long>();
        for (var point : page.path("points")) ids.add(point.path("payload").path("docId").asLong());
        var current = new HashSet<String>();
        if (!ids.isEmpty()) for (var row : documents.findByDocIdInAndDeletedAtIsNull(ids)) {
            current.add(row.getDocId() + "/" + row.getUpdatedAt());
        }
        var stale = new ArrayList<String>();
        for (var point : page.path("points")) {
            var p = point.path("payload");
            if (!current.contains(p.path("revision").asText())) stale.add(point.path("id").asText());
        }
        if (!stale.isEmpty()) post("/points/delete?wait=true", Map.of("points", stale));
        cleanupOffset = page.path("next_page_offset").asText(null);
    }

    JsonNode search(String query, List<String> revisions) {
        var match = Map.of("key", "revision", "match", Map.of("any", revisions));
        return post("/points/search", Map.of("vector", embed(List.of(query)).get(0),
                "filter", Map.of("must", List.of(match)), "limit", 24, "with_payload", true));
    }
}
