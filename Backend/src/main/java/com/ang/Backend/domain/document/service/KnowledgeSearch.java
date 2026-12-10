package com.ang.Backend.domain.document.service;

import com.ang.Backend.domain.document.repository.DocumentRepository;
import com.ang.Backend.domain.role.repository.UserRoleRepository;
import com.ang.Backend.domain.scope.repository.UserMembershipRepository;
import com.ang.Backend.domain.scope.service.ScopeService;
import com.ang.Backend.domain.user.entity.User;
import com.fasterxml.jackson.databind.JsonNode;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.*;

@Service
@RequiredArgsConstructor
public class KnowledgeSearch {
    private final ObjectProvider<KnowledgeIndex> index;
    private final DocumentRepository documents;
    private final UserRoleRepository roles;
    private final UserMembershipRepository memberships;
    private final ScopeService scopes;
    private final TransactionTemplate transactions;

    public record Hit(long docId, String title, String excerpt) {}

    private Set<String> readableVersions(User user) {
        boolean admin = roles.findByUserOrderByRoleLevelDesc(user).stream()
                .anyMatch(role -> role.getRole().getRoleLevel() >= 100);
        var ids = new HashSet<Integer>();
        if (!admin) for (var membership : memberships.findByUser(user)) {
            var scope = membership.getScope();
            var department = scopes.getLevel2Ancestor(scope);
            ids.addAll(scopes.getAllSubScopeIds(department == null ? scope : department));
        }
        var versions = new HashSet<String>();
        for (var row : documents.searchableVersions(user, admin, List.copyOf(ids))) {
            versions.add(row.getDocId() + "/" + row.getUpdatedAt());
        }
        return versions;
    }

    public boolean enabled() { return index.getIfAvailable() != null; }

    public List<Hit> search(User user, String query) {
        var allowed = transactions.execute(status -> readableVersions(user));
        if (allowed.isEmpty()) return List.of();
        var points = index.getObject().search(query, List.copyOf(allowed));
        return transactions.execute(status -> resolve(user, points));
    }

    private List<Hit> resolve(User user, JsonNode points) {
        var allowed = readableVersions(user);
        var hits = new LinkedHashMap<Long,Hit>();
        for (var point : points) {
            var payload = point.path("payload");
            String version = payload.path("revision").asText();
            long id = payload.path("docId").asLong();
            if (!allowed.contains(version) || hits.containsKey(id)) continue;
            var doc = documents.findById(id).orElse(null);
            if (doc == null || doc.getDeletedAt() != null || !KnowledgeIndex.revision(doc).equals(version)) continue;
            String body = doc.getOriginalContent();
            int start = payload.path("start").asInt(-1);
            int end = payload.path("end").asInt(-1);
            if (body == null || start < 0 || end <= start || end > body.length()) continue;
            hits.put(id, new Hit(id, doc.getTitle(), body.substring(start, Math.min(end, start + 640))));
            if (hits.size() == 5) break;
        }
        return List.copyOf(hits.values());
    }
}
