package com.ang.Backend.domain.document.controller;

import com.ang.Backend.domain.document.service.KnowledgeSearch;
import com.ang.Backend.domain.user.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

@RestController
@RequestMapping("/documents/knowledge")
@RequiredArgsConstructor
public class KnowledgeController {
    private final KnowledgeSearch search;
    private final UserRepository users;

    public record Query(String text) {}

    @GetMapping("/enabled")
    public boolean enabled() { return search.enabled(); }

    @PostMapping("/search")
    public List<KnowledgeSearch.Hit> search(@AuthenticationPrincipal UserDetails principal, @RequestBody Query query) {
        if (principal == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        var user = users.findByEmpNo(principal.getUsername())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
        if (query.text() == null || query.text().isBlank() || query.text().length() > 500)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if (!search.enabled()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        try {
            return search.search(user, query.text().strip());
        } catch (RestClientException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
    }
}
