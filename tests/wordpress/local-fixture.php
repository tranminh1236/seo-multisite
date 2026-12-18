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
      return ['id' => $id, 'url' => get_permalink($id), 'status' => get_post_status($id)];
    },
  ]);
});
