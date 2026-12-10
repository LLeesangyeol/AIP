package com.ang.Backend.domain.document.service;

import com.ang.Backend.domain.document.entity.DocumentEntity;
import com.ang.Backend.domain.document.repository.DocumentRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.net.InetSocketAddress;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class KnowledgeIndexTest {
    @Test
    void indexAndSearchUseLocalEmbeddingAndStoreOffsetsWithoutText() throws Exception {
        var mapper = new ObjectMapper();
        var writes = new CopyOnWriteArrayList<JsonNode>();
        var queries = new CopyOnWriteArrayList<JsonNode>();
        var inputs = new CopyOnWriteArrayList<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            JsonNode request = mapper.readTree(exchange.getRequestBody());
            var response = mapper.createObjectNode();
            if (path.equals("/api/embed")) {
                var rows = response.putArray("embeddings");
                for (var text : request.path("input")) {
                    inputs.add(text.asText());
                    var row = rows.addArray();
                    for (int i = 0; i < 1024; i++) row.add(0.1);
                }
            } else if (path.endsWith("/points/search")) {
                queries.add(request);
                response.putArray("result");
            } else if (exchange.getRequestMethod().equals("PUT") && path.endsWith("/points")) {
                request.path("points").forEach(writes::add);
                response.putObject("result");
            } else {
                response.putArray("result");
            }
            var bytes = mapper.writeValueAsBytes(response);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (var stream = exchange.getResponseBody()) { stream.write(bytes); }
        });
        server.start();
        String address = "http://127.0.0.1:" + server.getAddress().getPort();
        var repository = mock(DocumentRepository.class);
        var index = new KnowledgeIndex(repository, address, address);
        try {
            var time = LocalDateTime.of(2026, 12, 1, 12, 0);
            var row = mock(DocumentRepository.SearchVersion.class);
            when(row.getDocId()).thenReturn(7L);
            when(row.getUpdatedAt()).thenReturn(time);
            var text = "전산실 점검 기록 ".repeat(120);
            var doc = DocumentEntity.builder().docId(7L).updatedAt(time).originalContent(text).build();
            when(repository.findFirstByDocIdGreaterThanAndDeletedAtIsNullOrderByDocIdAsc(0L))
                    .thenReturn(Optional.of(row));
            when(repository.findById(7L)).thenReturn(Optional.of(doc));
            ReflectionTestUtils.invokeMethod(index, "tick");
            assertThat(writes).hasSize(2);
            assertThat(inputs).containsExactly(text.substring(900), text.substring(0, 1024));
            for (var point : writes) {
                var keys = new HashSet<String>();
                point.path("payload").fieldNames().forEachRemaining(keys::add);
                assertThat(keys).containsExactlyInAnyOrder("docId", "revision", "start", "end");
            }
            var version = KnowledgeIndex.revision(doc);
            index.search("점검", List.of(version));
            var filter = queries.getFirst().at("/filter/must/0");
            assertThat(filter.path("key").asText()).isEqualTo("revision");
            assertThat(filter.at("/match/any/0").asText()).isEqualTo(version);
        } finally {
            index.stop();
            server.stop(0);
        }
    }
}
