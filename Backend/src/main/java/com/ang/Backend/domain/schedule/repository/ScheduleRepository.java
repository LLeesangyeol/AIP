package com.ang.Backend.domain.schedule.repository;

import com.ang.Backend.domain.schedule.entity.Schedule;
import com.ang.Backend.domain.user.entity.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;

public interface ScheduleRepository extends JpaRepository<Schedule, Long> {
    List<Schedule> findByScopeAndDescriptionStartingWith(com.ang.Backend.domain.scope.entity.Scope scope, String descriptionPrefix);

    List<Schedule> findByOwnerOrderByStartDateAscStartTimeAsc(User owner);

    @Query("SELECT s FROM Schedule s LEFT JOIN s.scope scope WHERE (s.owner = :owner OR ((scope.scopeId = :scopeId OR scope.scopeCode = 'COMPANY01') AND s.type = 'DEPARTMENT')) " +
           "AND s.startDate <= :endDate AND s.endDate >= :startDate " +
           "ORDER BY s.startDate ASC, s.startTime ASC")
    List<Schedule> findByOwnerOrScopeAndDateRangeOverlap(
            @Param("owner") User owner,
            @Param("scopeId") Integer scopeId,
            @Param("startDate") LocalDate startDate,
            @Param("endDate") LocalDate endDate
    );

    @Query("SELECT s FROM Schedule s WHERE (s.owner = :owner OR (s.scope.scopeId = :scopeId AND s.type = 'DEPARTMENT')) " +
           "AND s.startDate BETWEEN :startDate AND :endDate " +
           "ORDER BY s.startDate ASC, s.startTime ASC")
    List<Schedule> findByOwnerOrScopeAndStartDateBetween(
            @Param("owner") User owner,
            @Param("scopeId") Integer scopeId,
            @Param("startDate") LocalDate startDate,
            @Param("endDate") LocalDate endDate
    );

    @Query("SELECT s FROM Schedule s WHERE s.owner = :owner " +
           "AND s.startDate <= :endDate AND s.endDate >= :startDate " +
           "ORDER BY s.startDate ASC, s.startTime ASC")
    List<Schedule> findByOwnerAndDateRange(
            @Param("owner") User owner,
            @Param("startDate") LocalDate startDate,
            @Param("endDate") LocalDate endDate
    );
}
