package com.ang.Backend.config;

import com.ang.Backend.domain.schedule.entity.Schedule;
import com.ang.Backend.domain.schedule.entity.ScheduleType;
import com.ang.Backend.domain.schedule.repository.ScheduleRepository;
import com.ang.Backend.domain.scope.repository.ScopeRepository;
import com.ang.Backend.domain.user.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.HashSet;

@Component
@RequiredArgsConstructor
@Slf4j
public class AcademicScheduleInitializer {
    private static final String LABEL = "영진전문대학교 학사일정";
    private final ScopeRepository scopes;
    private final UserRepository users;
    private final ScheduleRepository schedules;
    private final EntityManager entityManager;

    private record Event(LocalDate start, LocalDate end, String title) {}

    @Transactional(rollbackFor = IOException.class)
    public void load() throws IOException {
        var university = scopes.findByScopeCode("COMPANY01").orElseThrow();
        entityManager.lock(university, LockModeType.PESSIMISTIC_WRITE);
        var admin = users.findByEmpNo("admin").orElseThrow();
        var existing = new HashSet<Event>();
        for (var schedule : schedules.findByScopeAndDescriptionStartingWith(university, LABEL)) {
            existing.add(new Event(schedule.getStartDate(), schedule.getEndDate(), schedule.getTitle()));
        }
        int added = 0;
        var resource = new ClassPathResource("academic-schedules.tsv");
        try (var reader = new BufferedReader(new InputStreamReader(resource.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                String[] fields = line.split("\t", -1);
                var event = new Event(LocalDate.parse(fields[0]), LocalDate.parse(fields[1]), fields[2]);
                if (!existing.add(event)) continue;
                schedules.save(Schedule.builder().owner(admin).scope(university).type(ScheduleType.DEPARTMENT)
                        .startDate(event.start()).endDate(event.end()).title(event.title())
                        .startTime(LocalTime.MIDNIGHT).endTime(LocalTime.of(23, 59))
                        .description(LABEL + (fields[3].isBlank() ? "" : "\n장소 " + fields[3]))
                        .repeatType("NONE").build());
                added++;
            }
        }
        log.info("Academic calendar initialized. Inserted {} events.", added);
    }
}
