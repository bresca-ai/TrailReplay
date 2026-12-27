SELECT 'render_jobs' AS table_name, name, type, "notnull", dflt_value, pk FROM pragma_table_info('render_jobs')
UNION ALL SELECT 'render_codes', name, type, "notnull", dflt_value, pk FROM pragma_table_info('render_codes')
UNION ALL SELECT 'render_analytics_events', name, type, "notnull", dflt_value, pk FROM pragma_table_info('render_analytics_events')
UNION ALL SELECT 'render_upload_attempts', name, type, "notnull", dflt_value, pk FROM pragma_table_info('render_upload_attempts')
UNION ALL SELECT 'indexes', name, '', 0, NULL, 0 FROM sqlite_schema WHERE type = 'index' AND name = 'idx_render_upload_attempts_sweep';
