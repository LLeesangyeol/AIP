package com.ang.Backend.domain.document.service;

import java.io.ByteArrayInputStream;
import java.util.List;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ReviewedDocxTest {
    @Test
    void wordFilePreservesReviewedLinesAndNumbering() throws Exception {
        var lines = List.of("업무 인계·인수 초안", "", "1. 점검  완료", "#123 · R&D <개발팀>", "");
        var bytes = DocumentService.createReviewedDocxBytes(String.join("\r\n", lines));
        try (var word = new XWPFDocument(new ByteArrayInputStream(bytes))) {
            assertThat(word.getParagraphs()).extracting(XWPFParagraph::getText)
                    .containsExactlyElementsOf(lines);
        }
    }
}
