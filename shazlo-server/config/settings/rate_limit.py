from config.env import env

RATE_LIMITS_ENABLED = env.bool("RATE_LIMITS_ENABLED", default=True)
RATE_LIMIT_KEY_PREFIX = env("RATE_LIMIT_KEY_PREFIX", default="rl")

# Which request header carries the real client IP. Leave empty to use the connection's own
# address. Behind Cloudflare and Caddy the connection address is the proxy's, so production
# must set this (for example CF-Connecting-IP), and ONLY when the origin accepts traffic from
# Cloudflare alone. Otherwise anyone can send the header and pick their own "IP", which
# defeats every per-IP limit.
CLIENT_IP_HEADER = env("CLIENT_IP_HEADER", default="")
