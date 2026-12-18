<?php
/** Local disposable WordPress fixture only. Never install on a real site. */
add_filter('wp_is_application_passwords_available', '__return_true');
add_action('rest_api_init', function () {
  register_rest_route('open-seo/v1', '/schedule', [
    'methods' => 'POST',
    'permission_callback' => fn() => current_user_can('edit_posts'),
    'callback' => function (WP_REST_Request $request) {
      $key = sanitize_text_field($request->get_param('external_key'));
      $time = strtotime($request->get_param('scheduled_at') ?: '');
      if (!$key || !$time || $time <= time()) return new WP_Error('invalid_schedule', 'Future time and external key required', ['status' => 400]);
      $ids = get_posts(['post_type' => 'post', 'post_status' => 'any', 'meta_key' => '_open_seo_external_key', 'meta_value' => $key, 'fields' => 'ids', 'posts_per_page' => 1]);
      $id = $ids[0] ?? 0;
      $post = [
        'ID' => $id,
        'post_title' => sanitize_text_field($request->get_param('title')),
        'post_content' => wp_kses_post($request->get_param('content_html')),
        'post_excerpt' => sanitize_text_field($request->get_param('meta_description')),
        'post_status' => 'future',
        'post_date' => wp_date('Y-m-d H:i:s', $time),
        'post_date_gmt' => gmdate('Y-m-d H:i:s', $time),
      ];
      $id = wp_insert_post($post, true);
      if (is_wp_error($id)) return $id;
      update_post_meta($id, '_open_seo_external_key', $key);
      update_post_meta($id, '_open_seo_fingerprint', sanitize_text_field($request->get_param('fingerprint')));
      if ($request->get_param('simulate_lost_response')) return new WP_Error('simulated_lost_response', 'Response lost after WordPress saved the schedule', ['status' => 503]);
      return ['id' => $id, 'url' => get_permalink($id), 'status' => get_post_status($id)];
    },
  ]);
});
add_action('rest_api_init', function () {
  register_rest_route('open-seo/v1', '/lookup', [
    'methods' => 'GET',
    'permission_callback' => fn() => current_user_can('edit_posts'),
    'callback' => function (WP_REST_Request $request) {
      $key = sanitize_text_field($request->get_param('external_key'));
      if (!$key) return new WP_Error('missing_key', 'External key required', ['status' => 400]);
      $ids = get_posts(['post_type' => 'post', 'post_status' => 'any', 'meta_key' => '_open_seo_external_key', 'meta_value' => $key, 'fields' => 'ids', 'posts_per_page' => 1]);
      if (!$ids) return ['status' => 'missing'];
      $id = (int) $ids[0];
      return ['status' => get_post_status($id), 'id' => $id, 'fingerprint' => get_post_meta($id, '_open_seo_fingerprint', true), 'scheduled_at' => get_post_time('Y-m-d\TH:i:s', true, $id) . 'Z', 'url' => get_permalink($id)];
    },
  ]);
});
add_action('rest_api_init', function () {
  register_rest_route('open-seo/v1', '/cancel', [
    'methods' => 'POST',
    'permission_callback' => fn() => current_user_can('edit_posts'),
    'callback' => function (WP_REST_Request $request) {
      $key = sanitize_text_field($request->get_param('external_key'));
      if (!$key) return new WP_Error('missing_key', 'External key required', ['status' => 400]);
      $ids = get_posts(['post_type' => 'post', 'post_status' => 'any', 'meta_key' => '_open_seo_external_key', 'meta_value' => $key, 'fields' => 'ids', 'posts_per_page' => 1]);
      if (!$ids) return ['status' => 'missing'];
      $id = (int) $ids[0];
      $status = get_post_status($id);
      if ($status === 'publish') return ['status' => 'published', 'id' => $id];
      if ($status === 'future') {
        $updated = wp_update_post(['ID' => $id, 'post_status' => 'draft'], true);
        if (is_wp_error($updated)) return $updated;
        wp_clear_scheduled_hook('publish_future_post', [$id]);
      }
      $verified = get_post_status($id);
      if ($verified !== 'draft') return new WP_Error('cancel_not_verified', 'Schedule could not be cancelled', ['status' => 409]);
      return ['status' => 'draft', 'id' => $id];
    },
  ]);
});
add_action('wp_head', function () {
  if (!is_single()) return;
  $id = get_queried_object_id();
  if (!get_post_meta($id, '_open_seo_external_key', true)) return;
  $schema = [
    '@context' => 'https://schema.org',
    '@type' => 'Article',
    'headline' => get_the_title($id),
    'description' => get_the_excerpt($id),
    'mainEntityOfPage' => get_permalink($id),
    'datePublished' => get_post_time('c', true, $id),
  ];
  echo '<script type="application/ld+json">' . wp_json_encode($schema, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) . '</script>';
});
// The public loopback port (8081/8082) is not reachable from inside Docker.
// Keep request-driven WP-Cron automatic by using the container's own port 80.
add_filter('cron_request', function ($request) {
  $parts = wp_parse_url($request['url']);
  $request['url'] = 'http://127.0.0.1' . ($parts['path'] ?? '/wp-cron.php') . (isset($parts['query']) ? '?' . $parts['query'] : '');
  return $request;
});
