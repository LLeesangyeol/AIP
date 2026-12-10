package com.ang.Backend.domain.document.service;

import com.ang.Backend.domain.document.entity.DocumentEntity;
import com.ang.Backend.domain.document.repository.DocumentRepository;
import com.ang.Backend.domain.role.repository.UserRoleRepository;
import com.ang.Backend.domain.scope.repository.UserMembershipRepository;
import com.ang.Backend.domain.scope.service.ScopeService;
import com.ang.Backend.domain.user.entity.User;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class KnowledgeSearchTest {
    private final DocumentRepository documents = mock(DocumentRepository.class);
    private final KnowledgeIndex index = mock(KnowledgeIndex.class);
    private final User user = mock(User.class);
    private final LocalDateTime edited = LocalDateTime.of(2026, 12, 1, 12, 0);
    private final String version = "7/" + edited;
    private final KnowledgeSearch search;

    @SuppressWarnings("unchecked")
    KnowledgeSearchTest() {
        ObjectProvider<KnowledgeIndex> provider = mock(ObjectProvider.class);
        when(provider.getObject()).thenReturn(index);
        search = new KnowledgeSearch(provider, documents, mock(UserRoleRepository.class),
                mock(UserMembershipRepository.class), mock(ScopeService.class),
                new TransactionTemplate(mock(PlatformTransactionManager.class)));
    }

    private List<DocumentRepository.SearchVersion> readable() {
        var row = mock(DocumentRepository.SearchVersion.class);
        when(row.getDocId()).thenReturn(7L);
        when(row.getUpdatedAt()).thenReturn(edited);
        return List.of(row);
    }

    private void matchingPoint() {
        var points = new ObjectMapper().createArrayNode();
        points.addObject().putObject("payload").put("docId", 7).put("revision", version)
                .put("start", 3).put("end", 6);
        when(index.search("점검", List.of(version))).thenReturn(points);
    }

    @Test
    void noReadableDocumentsSkipsEmbedding() {
        assertTrue(search.search(user, "점검").isEmpty());
        verifyNoInteractions(index);
    }

    @Test
    void permissionRevokedDuringSearchPreventsReadingBody() {
        var permitted = readable();
        when(documents.searchableVersions(user, false, List.of())).thenReturn(permitted).thenReturn(List.of());
        matchingPoint();
        assertTrue(search.search(user, "점검").isEmpty());
        verify(documents, never()).findById(anyLong());
    }

    @Test
    void excerptComesFromCurrentReadableDocument() {
        var permitted = readable();
        when(documents.searchableVersions(user, false, List.of())).thenReturn(permitted);
        matchingPoint();
        var doc = DocumentEntity.builder().docId(7L).updatedAt(edited)
                .originalContent("행정 자료집").title("점검 기록").build();
        when(documents.findById(7L)).thenReturn(Optional.of(doc));
        assertEquals(List.of(new KnowledgeSearch.Hit(7, "점검 기록", "자료집")), search.search(user, "점검"));
        doc.setUpdatedAt(edited.plusSeconds(1));
        assertTrue(search.search(user, "점검").isEmpty());
        doc.setUpdatedAt(edited);
        doc.setDeletedAt(edited.plusDays(1));
        assertTrue(search.search(user, "점검").isEmpty());
    }
}
