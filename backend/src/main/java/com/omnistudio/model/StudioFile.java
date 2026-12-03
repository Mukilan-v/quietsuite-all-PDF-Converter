package com.omnistudio.model;

import java.util.List;

public record StudioFile(
        String id,
        String name,
        String category,
        String mimeType,
        long sizeBytes,
        String createdAt,
        String updatedAt,
        List<String> tags
) {
}
