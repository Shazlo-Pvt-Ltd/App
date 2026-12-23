
from django.urls import path

from .views.brand_views import brand_login, brand_signup

from .views.order_views import create_order_db, get_user_orders, place_cod_order_view

from .views.address_views import create_address, get_user_addresses

from .views.razorpay_views import create_order, razorpay_checkout, verify_payment

from .views.user_views import complete_google_profile, complete_signup, create_shadow_user, delete_account, google_login, register_fcm_token, signup,login, mark_seen_bulk, update_rewards
from .views.item_views import proxy_image
from .views.recommendation_views import discover_similar, get_recommendations, recalculateuservector
from .views.action_views import save_action,get_liked_items, remove_liked_item
from .views.closets_views import add_closet_items_to_cart, add_collaborator, create_closet, delete_closet, delete_items_from_closet,get_user_closets,add_item_to_closets
from .views.cart_views import get_cart,add_to_cart, remove_from_cart, set_cart_item_size
urlpatterns=[
   path("auth/signup", complete_signup),
   path("auth/login", login),
   path("auth/shadow", create_shadow_user),
   path("auth/delete", delete_account),
    path("auth/google-login", google_login),
    path("auth/complete-google-profile", complete_google_profile),
   ##uploading and handling items
   # items/create (bulk CSV import), items/getall (whole catalogue with embeddings),
   # items/find_dups (deletes products, rewrites carts) and order/all (every order with
   # addresses) were public with no caller in the app. Removed until they are rebuilt as
   # management commands or staff-only views (AUTH-FINDINGS.md B1, D2, D3, D4).
   path("items/getimage", proxy_image),

   ##swiping logics
   path("user/swipes",save_action),
   # Before the <str:user_id> route, which would also match "remove".
   path('liked-items/remove/', remove_liked_item),
   path('liked-items/<str:user_id>/', get_liked_items),


   ##getting recommends
   path("items/getinitial",get_recommendations),
   path("items/discover_similar",discover_similar),
   ##Recalulating the user vector to train model
   path("user/calculatevector", recalculateuservector),
   path("user/update_rewards", update_rewards),
   path("user/mark_seen_bulk", mark_seen_bulk),

   path("user/register_fcm",register_fcm_token),
   ##closets urls
   path('closets/create/', create_closet),
   path('closets/add-item/', add_item_to_closets),
   path('closets/<str:user_id>/', get_user_closets),
   path('closets/add-collab', add_collaborator),
   path('closets/delete', delete_closet),
   path('closets/add-to-cart', add_closet_items_to_cart),
   path('closets/delete-item',delete_items_from_closet),

   ##cart urls
     path('cart/<uuid:user_id>/', get_cart),
    path('cart/add/', add_to_cart),
    path('cart/remove/', remove_from_cart),
    path('cart/set-size/', set_cart_item_size),

    ##address routes
    path('address/', create_address),
    path('address/<uuid:user_id>/', get_user_addresses),
    ##razorpay payment routes
    path('order', create_order),
    path("razorpay-checkout/", razorpay_checkout),
    path("verify-payment/",verify_payment),

    ##order creation
    path('order-db/', create_order_db),
    # Cash on delivery: saves the order and emails each brand.
    path('order/cod/', place_cod_order_view),
    path('order/user/<uuid:user_id>', get_user_orders),

    ##seller
    path('seller-signup/',brand_signup),
    path('seller-login/', brand_login)
]