from config.env import env

RATE_LIMITS_ENABLED = env.bool("RATE_LIMITS_ENABLED", default=True)
RATE_LIMIT_KEY_PREFIX = env("RATE_LIMIT_KEY_PREFIX", default="rl")

# Which request header carries the real client IP. Empty (the default) uses the connection's
# own address, which is right for local development. Behind Cloudflare and Caddy the
# connection address is the proxy's, so every user would share one rate-limit bucket:
# production therefore REFUSES TO START unless this is set. Set it to the header your edge
# adds (for example CF-Connecting-IP) and ONLY when the origin accepts traffic from that edge
# alone, otherwise anyone can send the header and pick their own "IP". Set it to the word
# REMOTE_ADDR to say, on purpose, that no proxy is in front and the connection address is right.
CLIENT_IP_HEADER = env("CLIENT_IP_HEADER", default="").strip()
