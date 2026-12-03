package com.omnistudio.service;

import com.omnistudio.model.StorageStats;
import com.omnistudio.model.StudioFile;
import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

@Service
public class StorageService {

    private static final Pattern SAFE_ID_PATTERN = Pattern.compile("^[a-zA-Z0-9_-]{4,80}$");

    private final ObjectMapper objectMapper;
    private final Path rootDir;
    private final Path blobsDir;
    private final Path indexPath;
    private final long quotaBytes;
    private final Map<String, StudioFile> index = new ConcurrentHashMap<>();

    public StorageService(
            ObjectMapper objectMapper,
            @Value("${omnistudio.storage.dir:E:/QuietSuite.all/workspace-storage}") String storageDir,
            @Value("${omnistudio.storage.quota-bytes:2147483648}") long quotaBytes
    ) {
        this.objectMapper = objectMapper;
        this.rootDir = Paths.get(storageDir).toAbsolutePath().normalize();
        this.blobsDir = this.rootDir.resolve("blobs");
        this.indexPath = this.rootDir.resolve("index.json");
        this.quotaBytes = quotaBytes;
    }

    @PostConstruct
    public synchronized void init() throws IOException {
        Files.createDirectories(blobsDir);
        if (Files.exists(indexPath)) {
            List<StudioFile> saved = objectMapper.readValue(
                    indexPath.toFile(),
                    new TypeReference<List<StudioFile>>() {}
            );
            if (saved != null) {
                for (StudioFile file : saved) {
                    if (isSafeId(file.id()) && Files.exists(blobPath(file.id()))) {
                        index.put(file.id(), file);
                    }
                }
            }
        } else {
            persistIndex();
        }
    }

    public List<StudioFile> listFiles(String category, String query) {
        String catFilter = category == null ? "" : category.trim().toUpperCase(Locale.ROOT);
        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);

        return index.values().stream()
                .filter(f -> catFilter.isEmpty() || "ALL".equals(catFilter) || f.category().equalsIgnoreCase(catFilter))
                .filter(f -> q.isEmpty()
                        || f.name().toLowerCase(Locale.ROOT).contains(q)
                        || (f.tags() != null && f.tags().stream().anyMatch(t -> t.toLowerCase(Locale.ROOT).contains(q))))
                .sorted(Comparator.comparing(StudioFile::updatedAt).reversed())
                .toList();
    }

    public Optional<StudioFile> getMeta(String id) {
        if (!isSafeId(id)) {
            return Optional.empty();
        }
        return Optional.ofNullable(index.get(id));
    }

    public byte[] readBytes(String id) throws IOException {
        if (!isSafeId(id) || !index.containsKey(id)) {
            throw new IllegalArgumentException("File not found: " + id);
        }
        Path blob = blobPath(id);
        if (!Files.exists(blob)) {
            throw new IllegalArgumentException("File blob missing: " + id);
        }
        return Files.readAllBytes(blob);
    }

    public synchronized StudioFile saveMultipart(
            MultipartFile file,
            String requestedId,
            String name,
            String category,
            List<String> tags
    ) throws IOException {
        byte[] bytes = file.getBytes();
        String finalName = (name != null && !name.isBlank())
                ? name.trim()
                : Optional.ofNullable(file.getOriginalFilename()).orElse("untitled");
        String mime = Optional.ofNullable(file.getContentType()).orElse("application/octet-stream");
        return saveBytes(requestedId, finalName, category, mime, bytes, tags);
    }

    public synchronized StudioFile saveBase64(
            String requestedId,
            String name,
            String category,
            String mimeType,
            String contentBase64,
            List<String> tags
    ) throws IOException {
        String cleanBase64 = contentBase64;
        if (cleanBase64 != null && cleanBase64.contains(",")) {
            cleanBase64 = cleanBase64.substring(cleanBase64.indexOf(',') + 1);
        }
        byte[] bytes = cleanBase64 == null ? new byte[0] : Base64.getDecoder().decode(cleanBase64);
        String finalName = (name == null || name.isBlank()) ? "untitled" : name.trim();
        String mime = (mimeType == null || mimeType.isBlank()) ? "application/octet-stream" : mimeType.trim();
        return saveBytes(requestedId, finalName, category, mime, bytes, tags);
    }

    public synchronized StudioFile saveBytes(
            String requestedId,
            String name,
            String category,
            String mimeType,
            byte[] bytes,
            List<String> tags
    ) throws IOException {
        String id = (requestedId != null && isSafeId(requestedId))
                ? requestedId
                : "omni-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);

        String normalizedCategory = normalizeCategory(category, mimeType, name);
        String now = Instant.now().toString();
        StudioFile existing = index.get(id);
        String createdAt = existing != null ? existing.createdAt() : now;
        List<String> finalTags = tags != null ? tags : (existing != null ? existing.tags() : List.of());

        Files.write(blobPath(id), bytes);

        StudioFile updated = new StudioFile(
                id,
                name,
                normalizedCategory,
                mimeType,
                bytes.length,
                createdAt,
                now,
                finalTags
        );
        index.put(id, updated);
        persistIndex();
        return updated;
    }

    public synchronized Optional<StudioFile> patchMetadata(String id, String name, List<String> tags) throws IOException {
        if (!isSafeId(id)) {
            return Optional.empty();
        }
        StudioFile existing = index.get(id);
        if (existing == null) {
            return Optional.empty();
        }
        StudioFile updated = new StudioFile(
                existing.id(),
                (name != null && !name.isBlank()) ? name.trim() : existing.name(),
                existing.category(),
                existing.mimeType(),
                existing.sizeBytes(),
                existing.createdAt(),
                Instant.now().toString(),
                tags != null ? tags : existing.tags()
        );
        index.put(id, updated);
        persistIndex();
        return Optional.of(updated);
    }

    public synchronized boolean deleteFile(String id) throws IOException {
        if (!isSafeId(id)) {
            return false;
        }
        StudioFile removed = index.remove(id);
        Files.deleteIfExists(blobPath(id));
        if (removed != null) {
            persistIndex();
            return true;
        }
        return false;
    }

    public StorageStats getStats() {
        long used = 0;
        long pdfBytes = 0;
        long imageBytes = 0;
        long docBytes = 0;
        int pdfCount = 0;
        int imageCount = 0;
        int docCount = 0;

        for (StudioFile f : index.values()) {
            used += f.sizeBytes();
            switch (f.category()) {
                case "PDF" -> {
                    pdfBytes += f.sizeBytes();
                    pdfCount++;
                }
                case "IMAGE" -> {
                    imageBytes += f.sizeBytes();
                    imageCount++;
                }
                default -> {
                    docBytes += f.sizeBytes();
                    docCount++;
                }
            }
        }

        return new StorageStats(
                index.size(),
                used,
                quotaBytes,
                pdfBytes,
                imageBytes,
                docBytes,
                pdfCount,
                imageCount,
                docCount,
                rootDir.toString()
        );
    }

    private Path blobPath(String id) {
        return blobsDir.resolve(id + ".bin").normalize();
    }

    private boolean isSafeId(String id) {
        return id != null && SAFE_ID_PATTERN.matcher(id).matches();
    }

    private String normalizeCategory(String category, String mimeType, String name) {
        if (category != null && !category.isBlank()) {
            String upper = category.trim().toUpperCase(Locale.ROOT);
            if (upper.equals("PDF") || upper.equals("IMAGE") || upper.equals("DOC")) {
                return upper;
            }
        }
        String lowerName = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String lowerMime = mimeType == null ? "" : mimeType.toLowerCase(Locale.ROOT);
        if (lowerMime.contains("pdf") || lowerName.endsWith(".pdf")) {
            return "PDF";
        }
        if (lowerMime.startsWith("image/") || lowerName.matches(".*\\.(png|jpe?g|webp|gif|bmp|svg)$")) {
            return "IMAGE";
        }
        return "DOC";
    }

    private void persistIndex() throws IOException {
        List<StudioFile> snapshot = index.values().stream()
                .sorted(Comparator.comparing(StudioFile::updatedAt).reversed())
                .toList();
        objectMapper.writerWithDefaultPrettyPrinter().writeValue(indexPath.toFile(), snapshot);
    }
}
