from config.env import env

# Products read from other shops' websites (source = "scraped"). The app cannot sell them, so they
# are for trying the app out only: local development shows them, and staging may switch them on.
# Off, they are in no feed, store list, product page, Liked list or closet; nothing is deleted.
SHOW_SCRAPED_PRODUCTS = env.bool("SHOW_SCRAPED_PRODUCTS", default=False)
