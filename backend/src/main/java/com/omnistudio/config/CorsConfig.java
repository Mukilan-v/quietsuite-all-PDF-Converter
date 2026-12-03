package com.omnistudio.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class CorsConfig implements WebMvcConfigurer {

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
                .allowedOriginPatterns("*")
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("*")
                .exposedHeaders("Content-Disposition", "X-Studio-File-Id");
    }

    @Override
    public void addViewControllers(ViewControllerRegistry registry) {
        // Forward SPA client routes to index.html when served from Spring Boot static resources
        registry.addViewController("/pdf").setViewName("forward:/index.html");
        registry.addViewController("/image").setViewName("forward:/index.html");
        registry.addViewController("/docs").setViewName("forward:/index.html");
        registry.addViewController("/convert").setViewName("forward:/index.html");
        registry.addViewController("/vault").setViewName("forward:/index.html");
    }
}
