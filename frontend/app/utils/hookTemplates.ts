/** Corps personnalisé d'une notification Webhook d'Uptime Kuma, le même que dans la documentation. */
export const UPTIME_KUMA_BODY = `{
  "title": {{ msg | json }},
  "description": {{ hostnameOrURL | json }},
  "key": {{ monitorJSON.id | default: msg | truncate: 200 | json }},
  "done": {% if heartbeatJSON.status == 1 %}true{% else %}false{% endif %}
}`
