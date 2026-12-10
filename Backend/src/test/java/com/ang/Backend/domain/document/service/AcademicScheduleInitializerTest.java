package com.ang.Backend.domain.document.service;

import com.ang.Backend.common.enums.ScopeType;
import com.ang.Backend.config.AcademicScheduleInitializer;
import com.ang.Backend.domain.schedule.repository.ScheduleRepository;
import com.ang.Backend.domain.scope.entity.Scope;
import com.ang.Backend.domain.user.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager;
import org.springframework.context.annotation.Import;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

@DataJpaTest(properties = {"spring.jpa.properties.hibernate.dialect=org.hibernate.dialect.H2Dialect",
        "spring.jpa.hibernate.ddl-auto=create-drop"})
@Import(AcademicScheduleInitializer.class)
class AcademicScheduleInitializerTest {
    @Autowired TestEntityManager db;
    @Autowired AcademicScheduleInitializer initializer;
    @Autowired ScheduleRepository schedules;

    @Test
    void importsBothYearsOnceAndShowsEventsToUsersWithoutADepartment() throws Exception {
        db.persist(Scope.builder().scopeCode("COMPANY01").name("대학교").scopeType(ScopeType.COMPANY).build());
        db.persist(User.builder().empNo("admin").name("Admin").passwordHash("fixture").build());
        var viewer = db.persist(User.builder().empNo("viewer").name("Viewer").passwordHash("fixture").build());
        db.flush();
        initializer.load();
        initializer.load();
        var events = schedules.findByOwnerOrScopeAndDateRangeOverlap(viewer, null,
                LocalDate.of(2026, 3, 1), LocalDate.of(2028, 2, 29));
        assertThat(events).hasSize(73);
        assertThat(events).anyMatch(event -> event.getStartDate().equals(LocalDate.of(2028, 2, 29)));
    }
}
