/** Corps personnalisé d'une notification Webhook d'Uptime Kuma, le même que dans la documentation. */
export const UPTIME_KUMA_BODY = `{
  "title": {{ msg | json }},
  "description": {{ hostnameOrURL | json }},
  "key": {{ monitorJSON.id | default: msg | truncate: 200 | json }},
  "done": {% if heartbeatJSON.status == 1 %}true{% else %}false{% endif %}
}`

/** Corps JSON prêt à copier dans un nœud HTTP Request (POST) de n8n. */
export const N8N_BODY = `{
  "title": "{{ $json.title }}",
  "description": "{{ $json.description }}",
  "key": "{{ $json.id }}",
  "done": false
}`
