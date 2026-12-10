package com.ang.Backend.domain.document.service;

import com.ang.Backend.common.enums.ScopeType;
import com.ang.Backend.domain.document.entity.DocumentEntity;
import com.ang.Backend.domain.document.repository.DocumentRepository;
import com.ang.Backend.domain.scope.entity.Scope;
import com.ang.Backend.domain.user.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DataJpaTest(properties = {"spring.jpa.properties.hibernate.dialect=org.hibernate.dialect.H2Dialect",
        "spring.jpa.hibernate.ddl-auto=create-drop"})
class KnowledgeRepositoryTest {
    @Autowired TestEntityManager db;
    @Autowired DocumentRepository documents;

    private User user(String id) {
        return db.persist(User.builder().empNo(id).name(id).passwordHash("fixture").build());
    }

    private DocumentEntity document(User owner, Scope scope) {
        return db.persist(DocumentEntity.builder().owner(owner).scope(scope).build());
    }

    @Test
    void filterIncludesPersonalAndPermittedScopeAndExcludesTrashEvenForAdmin() {
        var reader = user("reader");
        var colleague = user("colleague");
        var team = db.persist(Scope.builder().scopeCode("IT").name("IT").scopeType(ScopeType.TEAM).build());
        var mine = document(reader, null);
        var shared = document(colleague, team);
        var privateDoc = document(colleague, null);
        document(reader, team).setDeletedAt(LocalDateTime.now());
        db.flush();
        assertThat(documents.searchableVersions(reader, false, List.of()))
                .extracting(DocumentRepository.SearchVersion::getDocId).containsExactly(mine.getDocId());
        assertThat(documents.searchableVersions(reader, false, List.of(team.getScopeId())))
                .extracting(DocumentRepository.SearchVersion::getDocId)
                .containsExactlyInAnyOrder(mine.getDocId(), shared.getDocId());
        assertThat(documents.searchableVersions(reader, true, List.of()))
                .extracting(DocumentRepository.SearchVersion::getDocId)
                .containsExactlyInAnyOrder(mine.getDocId(), shared.getDocId(), privateDoc.getDocId());
    }
    @Test
    void keywordMatchesUnindexedTitleAndRespectsReadableIds() {
        var owner = user("owner");
        var visible = document(owner, null);
        visible.setTitle("전산실 정기점검 결과");
        var excluded = document(owner, null);
        excluded.setTitle("전산실 비공개 기록");
        db.flush();
        assertThat(documents.matchKnowledgeTerm(List.of(visible.getDocId()), "전산실",
                org.springframework.data.domain.PageRequest.of(0, 5)))
                .extracting(DocumentEntity::getDocId).containsExactly(visible.getDocId());
    }
}
