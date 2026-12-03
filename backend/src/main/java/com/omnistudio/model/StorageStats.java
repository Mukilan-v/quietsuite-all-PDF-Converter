package com.omnistudio.model;

public record StorageStats(
        int totalFiles,
        long usedBytes,
        long quotaBytes,
        long pdfBytes,
        long imageBytes,
        long docBytes,
        int pdfCount,
        int imageCount,
        int docCount,
        String storagePath
) {
}
