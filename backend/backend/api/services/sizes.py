STANDARD_SIZES = ["XS", "S", "M", "L", "XL", "XXL"]


def available_sizes(item):
    """Sizes the bag offers for ``item``.

    Items with variants offer their own sizes, in variant order. Most scraped
    items have none, so they get the standard letter sizes; the brand confirms
    fit when it calls the customer about the cash-on-delivery order.
    """
    sizes = []
    for variant in item.variants.all():
        size = (variant.size or "").strip()
        if size and size not in sizes:
            sizes.append(size)
    return sizes or list(STANDARD_SIZES)
