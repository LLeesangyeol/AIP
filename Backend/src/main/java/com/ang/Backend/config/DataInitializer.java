package com.ang.Backend.config;

import com.ang.Backend.common.enums.ScopeType;
import com.ang.Backend.common.enums.UserStatus;
import com.ang.Backend.domain.role.entity.Role;
import com.ang.Backend.domain.role.entity.UserRole;
import com.ang.Backend.domain.role.repository.RoleRepository;
import com.ang.Backend.domain.role.repository.UserRoleRepository;
import com.ang.Backend.domain.scope.entity.Scope;
import com.ang.Backend.domain.scope.entity.UserMembership;
import com.ang.Backend.domain.scope.repository.ScopeRepository;
import com.ang.Backend.domain.scope.repository.UserMembershipRepository;
import com.ang.Backend.domain.user.entity.User;
import com.ang.Backend.domain.user.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.LocalDate;

@Slf4j
@Configuration
@RequiredArgsConstructor
public class DataInitializer {

    private final RoleRepository roleRepository;
    private final ScopeRepository scopeRepository;
    private final UserRepository userRepository;
    private final UserMembershipRepository userMembershipRepository;
    private final UserRoleRepository userRoleRepository;
    private final PasswordEncoder passwordEncoder;
    private final AcademicScheduleInitializer academicSchedules;

    @Bean
    public CommandLineRunner initData() {
        return args -> {
            backfillUserPositions();
            initRoles();
            initScopes();
            initUsers();
            academicSchedules.load();
        };
    }

    private void backfillUserPositions() {
        userRepository.findAll().stream()
                .filter(u -> u.getPosition() == null || u.getPosition().isBlank())
                .forEach(u -> userMembershipRepository.findByUser(u).stream()
                        .map(UserMembership::getPosition)
                        .filter(p -> p != null && !p.isBlank())
                        .findFirst()
                        .ifPresent(p -> {
                            u.setPosition(p);
                            userRepository.save(u);
                            log.info("[DataInitializer] {} 직급을 '{}'로 백필했습니다.", u.getEmpNo(), p);
                        }));
    }

    private void initRoles() {
        insertRoleIfAbsent(1,   "일반",      "일반 사용자 (팀원, 실무자)");
        insertRoleIfAbsent(50,  "관리자",     "부서 관리자 (팀장)");
        insertRoleIfAbsent(100, "최고관리자", "시스템 전체 운영자");
    }

    private void initScopes() {
        insertScopeIfAbsent("COMPANY01",         "영진전문대학교",                       ScopeType.COMPANY,    null);
        insertScopeIfAbsent("DEPT_IT", "IT지원센터", ScopeType.DEPARTMENT, "COMPANY01");
        insertScopeIfAbsent("IT_DEV", "개발팀", ScopeType.TEAM, "DEPT_IT");
        insertScopeIfAbsent("IT_OPS", "운영팀", ScopeType.TEAM, "DEPT_IT");
        ensureItTeamParent("IT_DEV", "개발팀", "DEPT_IT");
        ensureItTeamParent("IT_OPS", "운영팀", "DEPT_IT");
        insertScopeIfAbsent("DEPT_EDU",          "평생교육원",                           ScopeType.DEPARTMENT, "COMPANY01");
        insertScopeIfAbsent("ANG-EDU-OP_COMM",   "평생교육원 운영위원회",                 ScopeType.TEAM,       "DEPT_EDU");
        insertScopeIfAbsent("ANG-EDU-STAND_COMM","상임위원",                             ScopeType.TEAM,       "DEPT_EDU");
        insertScopeIfAbsent("ANG-EDU-LONG_CARE", "장기요양교육센터",                      ScopeType.TEAM,       "DEPT_EDU");
        insertScopeIfAbsent("ANG-EDU-EMERGENCY", "응급구조교육센터",                      ScopeType.TEAM,       "DEPT_EDU");
        insertScopeIfAbsent("ANG-EDU-NATIONAL",  "국고/일반과정(지역사회 협력·기여)",      ScopeType.TEAM,       "DEPT_EDU");
        insertScopeIfAbsent("ANG-EDU-ADMIN",     "행정지원",                             ScopeType.TEAM,       "DEPT_EDU");
    }

    private void initUsers() {
        // 1. 최고 관리자 (admin) - 평생교육원 소속 시스템운영자로 변경
        insertUserIfAbsent("admin", "최고관리자", "admin@ang.com", 100, "DEPT_EDU", "시스템운영자", "qwer1234!");

        // 2. 평생교육원 원장님 (manager)
        insertUserIfAbsent("manager", "김기종", "manager@ang.com", 50, "DEPT_EDU", "원장", "qwer1234!");
    }

    private void insertUserIfAbsent(String empNo, String name, String email, int roleLevel, String scopeCode, String position, String password) {
        if (userRepository.existsByEmpNo(empNo)) return;

        User user = User.builder()
                .empNo(empNo)
                .passwordHash(passwordEncoder.encode(password))
                .name(name)
                .email(email)
                .birthdate(LocalDate.of(1980, 1, 1))
                .status(UserStatus.ACTIVE)
                .position(position)
                .build();
        userRepository.save(user);
        createFolder("Users", empNo);

        Scope scope = scopeRepository.findByScopeCode(scopeCode).orElseThrow();
        userMembershipRepository.save(UserMembership.builder().user(user).scope(scope).position(position).build());

        Role role = roleRepository.findByRoleLevel(roleLevel).orElseThrow();
        userRoleRepository.save(new UserRole(user, scope, role));

        log.info("[DataInitializer] 테스트 계정 생성: {} ({})", name, empNo);
    }

    private void insertRoleIfAbsent(int level, String name, String description) {
        if (roleRepository.findByRoleLevel(level).isEmpty()) {
            roleRepository.save(Role.builder()
                    .name(name)
                    .roleLevel(level)
                    .description(description)
                    .build());
            log.info("[DataInitializer] 역할 생성: {} (level={})", name, level);
        }
    }

    private void ensureItTeamParent(String teamCode, String teamName, String parentCode) {
        Scope team = scopeRepository.findByScopeCode(teamCode).orElse(null);
        Scope parent = scopeRepository.findByScopeCode(parentCode).orElse(null);
        if (team == null || parent == null) {
            return;
        }
        if (!teamName.equals(team.getName()) || !parent.equals(team.getParentScope())) {
            team.setName(teamName);
            team.setParentScope(parent);
            scopeRepository.save(team);
            log.info("[DataInitializer] {} 소속을 {}로 설정했습니다.", teamName, parentCode);
        }
    }

    private void insertScopeIfAbsent(String code, String name, ScopeType type, String parentCode) {
        if (scopeRepository.existsByScopeCode(code)) return;

        Scope parent = parentCode != null
                ? scopeRepository.findByScopeCode(parentCode).orElse(null)
                : null;

        scopeRepository.save(Scope.builder()
                .scopeCode(code)
                .name(name)
                .scopeType(type)
                .parentScope(parent)
                .build());
        createFolder("Scopes", code);
        log.info("[DataInitializer] 부서 생성: {} ({})", name, code);
    }

    private void createFolder(String type, String code) {
        log.debug("Skipping local folder creation for {}/{} because files are stored in S3", type, code);
    }
}
