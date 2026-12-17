package com.icaroerasmo.dashboard.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.time.Duration;

/**
 * Caching rules for the static Angular bundle.
 *
 * <p>The generated JS/CSS files carry a content hash in their name (e.g.
 * {@code main-MK6XTKXD.js}), so they can be cached aggressively and treated
 * as immutable. The HTML entry point, the service worker and the web manifest
 * must never be cached, otherwise an installed PWA keeps serving the previous
 * bundle and never picks up new releases.
 */
@Configuration
public class StaticCacheConfig implements WebMvcConfigurer {

    private static final CacheControl IMMUTABLE = CacheControl
            .maxAge(Duration.ofDays(365))
            .cachePublic()
            .immutable();

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        // Hashed bundles: cache forever, they never change under the same name.
        registry.addResourceHandler("/*.js", "/*.css")
                .addResourceLocations("classpath:/static/")
                .setCacheControl(IMMUTABLE);

        // Entry point, service worker and manifest: always revalidate so a new
        // deployment reaches the installed PWA.
        registry.addResourceHandler("/index.html", "/sw.js", "/assets/manifest.webmanifest")
                .addResourceLocations("classpath:/static/")
                .setCacheControl(CacheControl.noCache());

        // Icons and other assets: short cache, revalidated on change.
        registry.addResourceHandler("/assets/**")
                .addResourceLocations("classpath:/static/")
                .setCacheControl(CacheControl.maxAge(Duration.ofDays(1)).cachePublic());
    }
}
