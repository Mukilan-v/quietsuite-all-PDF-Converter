package com.omnistudio.controller;

import com.omnistudio.model.StorageStats;
import com.omnistudio.model.StudioFile;
import com.omnistudio.service.StorageService;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.multipdf.PDFMergerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class StudioApiController {

    private final StorageService storageService;

    public StudioApiController(StorageService storageService) {
        this.storageService = storageService;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("status", "UP");
        info.put("app", "QuietSuite.all Backend");
        info.put("javaVersion", System.getProperty("java.version"));
        info.put("uptimeMs", ManagementFactory.getRuntimeMXBean().getUptime());
        info.put("timestamp", Instant.now().toString());
        info.put("storage", storageService.getStats());
        return info;
    }

    @GetMapping("/storage/stats")
    public StorageStats storageStats() {
        return storageService.getStats();
    }

    @GetMapping("/files")
    public List<StudioFile> listFiles(
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String q
    ) {
        return storageService.listFiles(category, q);
    }

    @PostMapping(value = "/files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<StudioFile> uploadMultipart(
            @RequestParam("file") MultipartFile file,
            @RequestParam(required = false) String id,
            @RequestParam(required = false) String name,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) List<String> tags
    ) throws IOException {
        StudioFile saved = storageService.saveMultipart(file, id, name, category, tags);
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    public record JsonUploadRequest(
            String id,
            String name,
            String category,
            String mimeType,
            String contentBase64,
            List<String> tags
    ) {}

    @PostMapping(value = "/files/json", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<StudioFile> uploadJson(@RequestBody JsonUploadRequest request) throws IOException {
        StudioFile saved = storageService.saveBase64(
                request.id(),
                request.name(),
                request.category(),
                request.mimeType(),
                request.contentBase64(),
                request.tags()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @GetMapping("/files/{id}/meta")
    public ResponseEntity<StudioFile> getMeta(@PathVariable String id) {
        return storageService.getMeta(id)
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    @GetMapping("/files/{id}")
    public ResponseEntity<byte[]> downloadFile(@PathVariable String id) throws IOException {
        StudioFile meta = storageService.getMeta(id).orElse(null);
        if (meta == null) {
            return ResponseEntity.notFound().build();
        }
        byte[] bytes = storageService.readBytes(id);
        MediaType mediaType;
        try {
            mediaType = MediaType.parseMediaType(meta.mimeType());
        } catch (Exception ex) {
            mediaType = MediaType.APPLICATION_OCTET_STREAM;
        }

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(mediaType);
        headers.setContentDisposition(
                ContentDisposition.inline()
                        .filename(meta.name(), StandardCharsets.UTF_8)
                        .build()
        );
        headers.set("X-Studio-File-Id", meta.id());
        return new ResponseEntity<>(bytes, headers, HttpStatus.OK);
    }

    @PutMapping(value = "/files/{id}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<StudioFile> updateJson(
            @PathVariable String id,
            @RequestBody JsonUploadRequest request
    ) throws IOException {
        StudioFile saved = storageService.saveBase64(
                id,
                request.name(),
                request.category(),
                request.mimeType(),
                request.contentBase64(),
                request.tags()
        );
        return ResponseEntity.ok(saved);
    }

    public record PatchMetaRequest(String name, List<String> tags) {}

    @PatchMapping(value = "/files/{id}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<StudioFile> patchMeta(
            @PathVariable String id,
            @RequestBody PatchMetaRequest request
    ) throws IOException {
        return storageService.patchMetadata(id, request.name(), request.tags())
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    @DeleteMapping("/files/{id}")
    public ResponseEntity<Map<String, Object>> deleteFile(@PathVariable String id) throws IOException {
        boolean deleted = storageService.deleteFile(id);
        if (!deleted) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(Map.of("deleted", true, "id", id));
    }

    @PostMapping(value = "/pdf/inspect", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> inspectPdf(@RequestParam("file") MultipartFile file) throws IOException {
        try (PDDocument doc = Loader.loadPDF(file.getBytes())) {
            PDDocumentInformation info = doc.getDocumentInformation();
            List<Map<String, Object>> pages = new ArrayList<>();
            int idx = 1;
            for (PDPage page : doc.getPages()) {
                var box = page.getMediaBox();
                pages.add(Map.of(
                        "page", idx++,
                        "width", box.getWidth(),
                        "height", box.getHeight(),
                        "rotation", page.getRotation()
                ));
            }
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("fileName", file.getOriginalFilename());
            result.put("pageCount", doc.getNumberOfPages());
            result.put("title", info.getTitle() == null ? "" : info.getTitle());
            result.put("author", info.getAuthor() == null ? "" : info.getAuthor());
            result.put("pages", pages);
            return ResponseEntity.ok(result);
        }
    }

    @PostMapping(value = "/pdf/merge", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<byte[]> mergePdfs(@RequestParam("files") List<MultipartFile> files) throws IOException {
        if (files == null || files.isEmpty()) {
            return ResponseEntity.badRequest().build();
        }
        PDFMergerUtility merger = new PDFMergerUtility();
        ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
        for (MultipartFile file : files) {
            merger.addSource(new RandomAccessReadBuffer(file.getBytes()));
        }
        merger.setDestinationStream(outputStream);
        merger.mergeDocuments(null);

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDisposition(ContentDisposition.attachment().filename("merged-quietsuite.pdf").build());
        return new ResponseEntity<>(outputStream.toByteArray(), headers, HttpStatus.OK);
    }

    @PostMapping(value = "/convert/pdf-to-text", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> convertPdfToText(@RequestParam("file") MultipartFile file) throws IOException {
        try (PDDocument doc = Loader.loadPDF(file.getBytes())) {
            PDFTextStripper stripper = new PDFTextStripper();
            int total = doc.getNumberOfPages();
            List<Map<String, Object>> pages = new ArrayList<>();
            for (int p = 1; p <= total; p++) {
                stripper.setStartPage(p);
                stripper.setEndPage(p);
                String text = stripper.getText(doc);
                pages.add(Map.of("page", p, "text", text == null ? "" : text.trim()));
            }
            return ResponseEntity.ok(Map.of(
                    "fileName", file.getOriginalFilename() == null ? "document.pdf" : file.getOriginalFilename(),
                    "pageCount", total,
                    "pages", pages
            ));
        }
    }

    @PostMapping(value = "/convert/pdf-to-images", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> convertPdfToImages(
            @RequestParam("file") MultipartFile file,
            @RequestParam(defaultValue = "png") String format,
            @RequestParam(defaultValue = "220") float dpi
    ) throws IOException {
        String fmt = format.toLowerCase(Locale.ROOT).equals("jpg") || format.toLowerCase(Locale.ROOT).equals("jpeg")
                ? "jpeg"
                : "png";
        float clampedDpi = Math.max(72f, Math.min(300f, dpi));

        try (PDDocument doc = Loader.loadPDF(file.getBytes())) {
            PDFRenderer renderer = new PDFRenderer(doc);
            int total = doc.getNumberOfPages();
            List<Map<String, Object>> pages = new ArrayList<>();

            for (int i = 0; i < total; i++) {
                BufferedImage img = renderer.renderImageWithDPI(i, clampedDpi, ImageType.RGB);
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                if ("jpeg".equals(fmt)) {
                    ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
                    ImageWriteParam param = writer.getDefaultWriteParam();
                    param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                    param.setCompressionQuality(0.96f);
                    try (ImageOutputStream ios = ImageIO.createImageOutputStream(baos)) {
                        writer.setOutput(ios);
                        writer.write(null, new IIOImage(img, null, null), param);
                    } finally {
                        writer.dispose();
                    }
                } else {
                    ImageIO.write(img, "png", baos);
                }
                String dataUrl = "data:image/" + fmt + ";base64," + Base64.getEncoder().encodeToString(baos.toByteArray());
                pages.add(Map.of(
                        "page", i + 1,
                        "width", img.getWidth(),
                        "height", img.getHeight(),
                        "dpi", clampedDpi,
                        "dataUrl", dataUrl
                ));
            }
            return ResponseEntity.ok(Map.of(
                    "fileName", file.getOriginalFilename() == null ? "document.pdf" : file.getOriginalFilename(),
                    "format", fmt,
                    "dpi", clampedDpi,
                    "pageCount", total,
                    "pages", pages
            ));
        }
    }

    @PostMapping(value = "/convert/images-to-pdf", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<byte[]> convertImagesToPdf(
            @RequestParam("files") List<MultipartFile> files,
            @RequestParam(defaultValue = "A4") String pageSize,
            @RequestParam(defaultValue = "NORMAL") String marginMode,
            @RequestParam(defaultValue = "AUTO") String orientation
    ) throws IOException {
        if (files == null || files.isEmpty()) {
            return ResponseEntity.badRequest().build();
        }
        String mode = pageSize.toUpperCase(Locale.ROOT);
        String marginOpt = marginMode.toUpperCase(Locale.ROOT);
        String orientOpt = orientation.toUpperCase(Locale.ROOT);

        try (PDDocument doc = new PDDocument()) {
            for (MultipartFile mf : files) {
                byte[] rawBytes = mf.getBytes();
                BufferedImage bi = ImageIO.read(new ByteArrayInputStream(rawBytes));
                if (bi == null) {
                    continue;
                }

                String fname = mf.getOriginalFilename() == null ? "" : mf.getOriginalFilename().toLowerCase(Locale.ROOT);
                String ctype = mf.getContentType() == null ? "" : mf.getContentType().toLowerCase(Locale.ROOT);
                PDImageXObject pdImage;
                if (ctype.contains("jpeg") || ctype.contains("jpg") || ctype.contains("png")
                        || fname.endsWith(".jpg") || fname.endsWith(".jpeg") || fname.endsWith(".png")) {
                    // Preserve original lossless PNG or original JPEG bytes without re-compression
                    pdImage = PDImageXObject.createFromByteArray(doc, rawBytes, mf.getOriginalFilename());
                } else {
                    ByteArrayOutputStream pngOut = new ByteArrayOutputStream();
                    ImageIO.write(bi, "png", pngOut);
                    pdImage = PDImageXObject.createFromByteArray(doc, pngOut.toByteArray(), mf.getOriginalFilename());
                }

                PDRectangle rect;
                if ("FIT".equals(mode)) {
                    rect = new PDRectangle(bi.getWidth(), bi.getHeight());
                } else {
                    PDRectangle base = "LETTER".equals(mode) ? PDRectangle.LETTER : PDRectangle.A4;
                    boolean makeLandscape = "LANDSCAPE".equals(orientOpt)
                            || ("AUTO".equals(orientOpt) && bi.getWidth() > bi.getHeight());
                    rect = makeLandscape ? new PDRectangle(base.getHeight(), base.getWidth()) : base;
                }

                PDPage page = new PDPage(rect);
                doc.addPage(page);

                float pageW = rect.getWidth();
                float pageH = rect.getHeight();
                float margin = "FIT".equals(mode) || "NONE".equals(marginOpt)
                        ? 0f
                        : ("WIDE".equals(marginOpt) ? 44f : 24f);
                float availW = pageW - margin * 2;
                float availH = pageH - margin * 2;
                float scale = Math.min(availW / bi.getWidth(), availH / bi.getHeight());
                float drawW = bi.getWidth() * scale;
                float drawH = bi.getHeight() * scale;
                float x = (pageW - drawW) / 2f;
                float y = (pageH - drawH) / 2f;

                try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                    cs.drawImage(pdImage, x, y, drawW, drawH);
                }
            }

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_PDF);
            headers.setContentDisposition(ContentDisposition.attachment().filename("images-converted.pdf").build());
            return new ResponseEntity<>(out.toByteArray(), headers, HttpStatus.OK);
        }
    }
}
