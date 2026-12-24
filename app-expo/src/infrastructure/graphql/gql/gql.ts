/* eslint-disable */
import * as types from './graphql';
import type { TypedDocumentNode as DocumentNode } from '@graphql-typed-document-node/core';

/**
 * Map of all GraphQL operations in the project.
 *
 * This map has several performance disadvantages:
 * 1. It is not tree-shakeable, so it will include all operations in the project.
 * 2. It is not minifiable, so the string of a GraphQL query will be multiple times inside the bundle.
 * 3. It does not support dead code elimination, so it will add unused operations.
 *
 * Therefore it is highly recommended to use the babel or swc plugin for production.
 * Learn more about it here: https://the-guild.dev/graphql/codegen/plugins/presets/preset-client#reducing-bundle-size
 */
type Documents = {
    "\n  query ProfileSummary {\n    me {\n      id\n      firstName\n      email\n    }\n    addresses {\n      id\n    }\n  }\n": typeof types.ProfileSummaryDocument,
    "\n  query Addresses {\n    addresses {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n": typeof types.AddressesDocument,
    "\n  mutation AddressUpdate($input: AddressInput!) {\n    addressSave(input: $input) {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n": typeof types.AddressUpdateDocument,
    "\n  mutation AddressCreate($input: AddressInput!) {\n    addressSave(input: $input) {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n": typeof types.AddressCreateDocument,
    "\n  query Serviceability($pincode: String!) {\n    serviceability(pincode: $pincode)\n  }\n": typeof types.ServiceabilityDocument,
    "\n  mutation AddressDelete($id: UUID!) {\n    addressDelete(id: $id)\n  }\n": typeof types.AddressDeleteDocument,
    "\n  mutation CartAdd($variantId: UUID!, $quantity: Int!) {\n    cartAdd(variantId: $variantId, quantity: $quantity) {\n      ...BagCart\n    }\n  }\n": typeof types.CartAddDocument,
    "\n  fragment BagCart on Cart {\n    subtotalPaise\n    lines {\n      id\n      quantity\n      variant {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      product {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        minPricePaise\n        buyable\n        externalUrl\n      }\n    }\n  }\n": typeof types.BagCartFragmentDoc,
    "\n  query Bag {\n    cart {\n      ...BagCart\n    }\n  }\n": typeof types.BagDocument,
    "\n  mutation CartSetQuantity($lineId: UUID!, $quantity: Int!) {\n    cartSetQuantity(lineId: $lineId, quantity: $quantity) {\n      ...BagCart\n    }\n  }\n": typeof types.CartSetQuantityDocument,
    "\n  mutation CartRemove($lineId: UUID!) {\n    cartRemove(lineId: $lineId) {\n      ...BagCart\n    }\n  }\n": typeof types.CartRemoveDocument,
    "\n  query BagCard($id: UUID!) {\n    product(id: $id) {\n      id\n      title\n      brandName\n      vendor {\n        id\n        name\n      }\n      images {\n        url\n        position\n      }\n      variants {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      minPricePaise\n      buyable\n      externalUrl\n      shareUrl\n      rating {\n        average\n        count\n      }\n      sizeChart {\n        sizeGroup\n        unit\n        columns\n        rows {\n          size\n          values\n        }\n        photoUrl\n      }\n    }\n  }\n": typeof types.BagCardDocument,
    "\n  query BagSizes {\n    cart {\n      lines {\n        id\n        product {\n          id\n          variants {\n            id\n            size\n            inStock\n            pricePaise\n            mrpPaise\n          }\n          sizeChart {\n            sizeGroup\n            unit\n            columns\n            rows {\n              size\n              values\n            }\n            photoUrl\n          }\n        }\n      }\n    }\n  }\n": typeof types.BagSizesDocument,
    "\n  fragment CheckoutAttemptFields on CheckoutAttempt {\n    id\n    status\n    reason\n    expiresAt\n    paymentMethod\n    totalPaise\n    lines {\n      productId\n      variantId\n      title\n      size\n      color\n      imageUrl\n      quantity\n      unitPricePaise\n      lineTotalPaise\n    }\n    groups {\n      vendor {\n        id\n        name\n      }\n      subtotalPaise\n      deliveryFeePaise\n      totalPaise\n    }\n    deliveryAddress {\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n    }\n    orders {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      vendor {\n        id\n        name\n      }\n    }\n  }\n": typeof types.CheckoutAttemptFieldsFragmentDoc,
    "\n  mutation CheckoutStart($input: CheckoutStartInput!, $idempotencyKey: String!) {\n    checkoutStart(input: $input, idempotencyKey: $idempotencyKey) {\n      ...CheckoutAttemptFields\n    }\n  }\n": typeof types.CheckoutStartDocument,
    "\n  mutation CheckoutConfirm($attemptId: UUID!) {\n    checkoutConfirm(attemptId: $attemptId) {\n      attempt {\n        ...CheckoutAttemptFields\n      }\n    }\n  }\n": typeof types.CheckoutConfirmDocument,
    "\n  mutation CheckoutCancel($attemptId: UUID!) {\n    checkoutCancel(attemptId: $attemptId) {\n      ...CheckoutAttemptFields\n    }\n  }\n": typeof types.CheckoutCancelDocument,
    "\n  query CheckoutAttempt($id: UUID!) {\n    checkoutAttempt(id: $id) {\n      ...CheckoutAttemptFields\n    }\n  }\n": typeof types.CheckoutAttemptDocument,
    "\n  query CheckoutAttemptByKey($idempotencyKey: String!) {\n    checkoutAttemptByKey(idempotencyKey: $idempotencyKey) {\n      ...CheckoutAttemptFields\n    }\n  }\n": typeof types.CheckoutAttemptByKeyDocument,
    "\n  query CheckoutOptions {\n    publicConfig {\n      paymentMethods\n    }\n  }\n": typeof types.CheckoutOptionsDocument,
    "\n  query CheckoutAddresses {\n    addresses {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n    }\n  }\n": typeof types.CheckoutAddressesDocument,
    "\n  query Closet($id: UUID!) {\n    me {\n      id\n    }\n    closet(id: $id) {\n      id\n      name\n      itemCount\n      members {\n        id\n        firstName\n        role\n      }\n      entries {\n        addedAt\n        addedBy {\n          id\n          firstName\n        }\n        product {\n          id\n          title\n          brandName\n          vendor {\n            id\n            name\n          }\n          images {\n            url\n            position\n          }\n          variants {\n            id\n            size\n            pricePaise\n            mrpPaise\n            inStock\n          }\n          minPricePaise\n          buyable\n          externalUrl\n          shareUrl\n          rating {\n            average\n            count\n          }\n          sizeChart {\n            sizeGroup\n            unit\n            columns\n            rows {\n              size\n              values\n            }\n            photoUrl\n          }\n        }\n      }\n    }\n  }\n": typeof types.ClosetDocument,
    "\n  mutation ClosetRemoveItem($closetId: UUID!, $productId: UUID!) {\n    closetRemoveItem(closetId: $closetId, productId: $productId) {\n      id\n      itemCount\n    }\n  }\n": typeof types.ClosetRemoveItemDocument,
    "\n  mutation ClosetAddToCart($closetId: UUID!, $productIds: [UUID!]!) {\n    closetAddToCart(closetId: $closetId, productIds: $productIds) {\n      subtotalPaise\n    }\n  }\n": typeof types.ClosetAddToCartDocument,
    "\n  mutation ClosetLeave($closetId: UUID!) {\n    closetLeave(closetId: $closetId)\n  }\n": typeof types.ClosetLeaveDocument,
    "\n  mutation ClosetInvite($closetId: UUID!, $role: ClosetInviteRole!) {\n    closetInvite(closetId: $closetId, role: $role)\n  }\n": typeof types.ClosetInviteDocument,
    "\n  mutation ClosetInviteRevoke($closetId: UUID!) {\n    closetInviteRevoke(closetId: $closetId)\n  }\n": typeof types.ClosetInviteRevokeDocument,
    "\n  query ShareConfig {\n    publicConfig {\n      webBaseUrl\n    }\n  }\n": typeof types.ShareConfigDocument,
    "\n  mutation ClosetRename($closetId: UUID!, $name: String!) {\n    closetRename(closetId: $closetId, name: $name) {\n      id\n      name\n    }\n  }\n": typeof types.ClosetRenameDocument,
    "\n  mutation ClosetDelete($closetId: UUID!) {\n    closetDelete(closetId: $closetId)\n  }\n": typeof types.ClosetDeleteDocument,
    "\n  query Closets {\n    me {\n      id\n    }\n    closets {\n      id\n      name\n      itemCount\n      members {\n        id\n        firstName\n        role\n      }\n      items {\n        id\n        images {\n          url\n          position\n        }\n      }\n    }\n  }\n": typeof types.ClosetsDocument,
    "\n  mutation ClosetCreate($name: String!) {\n    closetCreate(name: $name) {\n      id\n      name\n    }\n  }\n": typeof types.ClosetCreateDocument,
    "\n  mutation ClosetAddItem($closetIds: [UUID!]!, $productId: UUID!) {\n    closetAddItem(closetIds: $closetIds, productId: $productId) {\n      id\n      itemCount\n    }\n  }\n": typeof types.ClosetAddItemDocument,
    "\n  query ClosetInvitePreview($token: String!) {\n    closetInvitePreview(token: $token) {\n      closetName\n      itemCount\n      previews\n      inviterFirstName\n      memberCount\n      role\n    }\n  }\n": typeof types.ClosetInvitePreviewDocument,
    "\n  mutation ClosetJoin($token: String!) {\n    closetJoin(token: $token) {\n      id\n      name\n    }\n  }\n": typeof types.ClosetJoinDocument,
    "\n  query Diagnostics {\n    serverVersion\n    publicConfig {\n      signInMethods\n    }\n  }\n": typeof types.DiagnosticsDocument,
    "\n  mutation DiagnosticsStartSession {\n    startSession {\n      id\n      role\n    }\n  }\n": typeof types.DiagnosticsStartSessionDocument,
    "\n  query Feed($input: FeedInput!) {\n    feed(input: $input) {\n      slateId\n      products {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        variants {\n          id\n          size\n          pricePaise\n          mrpPaise\n          inStock\n        }\n        minPricePaise\n        buyable\n        externalUrl\n        shareUrl\n        rating {\n          average\n          count\n        }\n        sizeChart {\n          sizeGroup\n          unit\n          columns\n          rows {\n            size\n            values\n          }\n          photoUrl\n        }\n      }\n    }\n  }\n": typeof types.FeedDocument,
    "\n  mutation FeedRestart {\n    feedRestart\n  }\n": typeof types.FeedRestartDocument,
    "\n  query FeedFilterOptions($gender: ProductGender) {\n    feedFilterOptions(gender: $gender) {\n      priceRange {\n        minPaise\n        maxPaise\n      }\n      categories {\n        slug\n        name\n        count\n      }\n      colors\n      materials {\n        name\n        count\n      }\n    }\n  }\n": typeof types.FeedFilterOptionsDocument,
    "\n  query FilterBrands($gender: ProductGender) {\n    stores(gender: $gender, search: \"\") {\n      kind\n      vendorId\n      brand\n      name\n      city\n      logoUrl\n      previewImages\n    }\n  }\n": typeof types.FilterBrandsDocument,
    "\n  mutation SwipeEventsRecord($inputs: [SwipeInput!]!) {\n    swipeEventsRecord(inputs: $inputs) {\n      results {\n        clientEventId\n        status\n        code\n        field\n      }\n    }\n  }\n": typeof types.SwipeEventsRecordDocument,
    "\n  query ViewerGender {\n    me {\n      id\n      gender\n    }\n  }\n": typeof types.ViewerGenderDocument,
    "\n  query LikedProducts($cursor: String, $limit: Int) {\n    likedProducts(cursor: $cursor, limit: $limit) {\n      cursor\n      product {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        variants {\n          id\n          size\n          pricePaise\n          mrpPaise\n          inStock\n        }\n        minPricePaise\n        buyable\n        externalUrl\n      }\n    }\n  }\n": typeof types.LikedProductsDocument,
    "\n  mutation LikeRemove($productId: UUID!) {\n    likeRemove(productId: $productId)\n  }\n": typeof types.LikeRemoveDocument,
    "\n  query LikedCard($id: UUID!) {\n    product(id: $id) {\n      id\n      title\n      brandName\n      vendor {\n        id\n        name\n      }\n      images {\n        url\n        position\n      }\n      variants {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      minPricePaise\n      buyable\n      externalUrl\n      shareUrl\n      rating {\n        average\n        count\n      }\n      sizeChart {\n        sizeGroup\n        unit\n        columns\n        rows {\n          size\n          values\n        }\n        photoUrl\n      }\n    }\n  }\n": typeof types.LikedCardDocument,
    "\n  query Order($id: UUID!) {\n    order(id: $id) {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      vendor {\n        id\n        name\n      }\n      items {\n        id\n        title\n        size\n        imageUrl\n        unitPricePaise\n        quantity\n      }\n      history {\n        status\n        at\n      }\n    }\n  }\n": typeof types.OrderDocument,
    "\n  mutation OrderCancel($id: UUID!) {\n    orderCancel(id: $id) {\n      id\n      status\n      history {\n        status\n        at\n      }\n    }\n  }\n": typeof types.OrderCancelDocument,
    "\n  query Orders($cursor: String, $limit: Int) {\n    orders(cursor: $cursor, limit: $limit) {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      cursor\n      vendor {\n        id\n        name\n      }\n      items {\n        id\n        imageUrl\n        quantity\n      }\n      history {\n        status\n        at\n      }\n    }\n  }\n": typeof types.OrdersDocument,
    "\n  mutation ReturnRequest($orderId: UUID!, $itemIds: [UUID!]!, $reason: String!) {\n    returnRequest(orderId: $orderId, itemIds: $itemIds, reason: $reason) {\n      id\n      status\n      history {\n        status\n        at\n      }\n    }\n  }\n": typeof types.ReturnRequestDocument,
    "\n  query ProductDetails($id: UUID!) {\n    product(id: $id) {\n      id\n      description\n      fabric\n      returnable\n      returnWindowDays\n    }\n  }\n": typeof types.ProductDetailsDocument,
    "\n  query ProductReviews($productId: UUID!, $limit: Int) {\n    productReviews(productId: $productId, limit: $limit) {\n      id\n      body\n      authorFirstName\n      photoUrls\n      approvedAt\n    }\n  }\n": typeof types.ProductReviewsDocument,
    "\n  query Stores($gender: ProductGender, $search: String!) {\n    stores(gender: $gender, search: $search) {\n      kind\n      vendorId\n      brand\n      name\n      genders\n      previewImages\n    }\n  }\n": typeof types.StoresDocument,
    "\n  mutation AccountDelete {\n    accountDelete\n  }\n": typeof types.AccountDeleteDocument,
    "\n  query AccountProbe {\n    me {\n      id\n    }\n  }\n": typeof types.AccountProbeDocument,
    "\n  mutation CompleteSignUp($input: CompleteSignUpInput!) {\n    completeSignUp(input: $input) {\n      id\n      role\n    }\n  }\n": typeof types.CompleteSignUpDocument,
    "\n  query OpenOrders($cursor: String, $limit: Int) {\n    orders(cursor: $cursor, limit: $limit) {\n      id\n      status\n      cursor\n    }\n  }\n": typeof types.OpenOrdersDocument,
    "\n  query ConsentVersions {\n    publicConfig {\n      termsVersion\n      privacyVersion\n    }\n  }\n": typeof types.ConsentVersionsDocument,
    "\n  query MinAppVersion {\n    publicConfig {\n      minAppVersion\n    }\n  }\n": typeof types.MinAppVersionDocument,
    "\n  mutation StartSession {\n    startSession {\n      id\n      role\n    }\n  }\n": typeof types.StartSessionDocument,
};
const documents: Documents = {
    "\n  query ProfileSummary {\n    me {\n      id\n      firstName\n      email\n    }\n    addresses {\n      id\n    }\n  }\n": types.ProfileSummaryDocument,
    "\n  query Addresses {\n    addresses {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n": types.AddressesDocument,
    "\n  mutation AddressUpdate($input: AddressInput!) {\n    addressSave(input: $input) {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n": types.AddressUpdateDocument,
    "\n  mutation AddressCreate($input: AddressInput!) {\n    addressSave(input: $input) {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n": types.AddressCreateDocument,
    "\n  query Serviceability($pincode: String!) {\n    serviceability(pincode: $pincode)\n  }\n": types.ServiceabilityDocument,
    "\n  mutation AddressDelete($id: UUID!) {\n    addressDelete(id: $id)\n  }\n": types.AddressDeleteDocument,
    "\n  mutation CartAdd($variantId: UUID!, $quantity: Int!) {\n    cartAdd(variantId: $variantId, quantity: $quantity) {\n      ...BagCart\n    }\n  }\n": types.CartAddDocument,
    "\n  fragment BagCart on Cart {\n    subtotalPaise\n    lines {\n      id\n      quantity\n      variant {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      product {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        minPricePaise\n        buyable\n        externalUrl\n      }\n    }\n  }\n": types.BagCartFragmentDoc,
    "\n  query Bag {\n    cart {\n      ...BagCart\n    }\n  }\n": types.BagDocument,
    "\n  mutation CartSetQuantity($lineId: UUID!, $quantity: Int!) {\n    cartSetQuantity(lineId: $lineId, quantity: $quantity) {\n      ...BagCart\n    }\n  }\n": types.CartSetQuantityDocument,
    "\n  mutation CartRemove($lineId: UUID!) {\n    cartRemove(lineId: $lineId) {\n      ...BagCart\n    }\n  }\n": types.CartRemoveDocument,
    "\n  query BagCard($id: UUID!) {\n    product(id: $id) {\n      id\n      title\n      brandName\n      vendor {\n        id\n        name\n      }\n      images {\n        url\n        position\n      }\n      variants {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      minPricePaise\n      buyable\n      externalUrl\n      shareUrl\n      rating {\n        average\n        count\n      }\n      sizeChart {\n        sizeGroup\n        unit\n        columns\n        rows {\n          size\n          values\n        }\n        photoUrl\n      }\n    }\n  }\n": types.BagCardDocument,
    "\n  query BagSizes {\n    cart {\n      lines {\n        id\n        product {\n          id\n          variants {\n            id\n            size\n            inStock\n            pricePaise\n            mrpPaise\n          }\n          sizeChart {\n            sizeGroup\n            unit\n            columns\n            rows {\n              size\n              values\n            }\n            photoUrl\n          }\n        }\n      }\n    }\n  }\n": types.BagSizesDocument,
    "\n  fragment CheckoutAttemptFields on CheckoutAttempt {\n    id\n    status\n    reason\n    expiresAt\n    paymentMethod\n    totalPaise\n    lines {\n      productId\n      variantId\n      title\n      size\n      color\n      imageUrl\n      quantity\n      unitPricePaise\n      lineTotalPaise\n    }\n    groups {\n      vendor {\n        id\n        name\n      }\n      subtotalPaise\n      deliveryFeePaise\n      totalPaise\n    }\n    deliveryAddress {\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n    }\n    orders {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      vendor {\n        id\n        name\n      }\n    }\n  }\n": types.CheckoutAttemptFieldsFragmentDoc,
    "\n  mutation CheckoutStart($input: CheckoutStartInput!, $idempotencyKey: String!) {\n    checkoutStart(input: $input, idempotencyKey: $idempotencyKey) {\n      ...CheckoutAttemptFields\n    }\n  }\n": types.CheckoutStartDocument,
    "\n  mutation CheckoutConfirm($attemptId: UUID!) {\n    checkoutConfirm(attemptId: $attemptId) {\n      attempt {\n        ...CheckoutAttemptFields\n      }\n    }\n  }\n": types.CheckoutConfirmDocument,
    "\n  mutation CheckoutCancel($attemptId: UUID!) {\n    checkoutCancel(attemptId: $attemptId) {\n      ...CheckoutAttemptFields\n    }\n  }\n": types.CheckoutCancelDocument,
    "\n  query CheckoutAttempt($id: UUID!) {\n    checkoutAttempt(id: $id) {\n      ...CheckoutAttemptFields\n    }\n  }\n": types.CheckoutAttemptDocument,
    "\n  query CheckoutAttemptByKey($idempotencyKey: String!) {\n    checkoutAttemptByKey(idempotencyKey: $idempotencyKey) {\n      ...CheckoutAttemptFields\n    }\n  }\n": types.CheckoutAttemptByKeyDocument,
    "\n  query CheckoutOptions {\n    publicConfig {\n      paymentMethods\n    }\n  }\n": types.CheckoutOptionsDocument,
    "\n  query CheckoutAddresses {\n    addresses {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n    }\n  }\n": types.CheckoutAddressesDocument,
    "\n  query Closet($id: UUID!) {\n    me {\n      id\n    }\n    closet(id: $id) {\n      id\n      name\n      itemCount\n      members {\n        id\n        firstName\n        role\n      }\n      entries {\n        addedAt\n        addedBy {\n          id\n          firstName\n        }\n        product {\n          id\n          title\n          brandName\n          vendor {\n            id\n            name\n          }\n          images {\n            url\n            position\n          }\n          variants {\n            id\n            size\n            pricePaise\n            mrpPaise\n            inStock\n          }\n          minPricePaise\n          buyable\n          externalUrl\n          shareUrl\n          rating {\n            average\n            count\n          }\n          sizeChart {\n            sizeGroup\n            unit\n            columns\n            rows {\n              size\n              values\n            }\n            photoUrl\n          }\n        }\n      }\n    }\n  }\n": types.ClosetDocument,
    "\n  mutation ClosetRemoveItem($closetId: UUID!, $productId: UUID!) {\n    closetRemoveItem(closetId: $closetId, productId: $productId) {\n      id\n      itemCount\n    }\n  }\n": types.ClosetRemoveItemDocument,
    "\n  mutation ClosetAddToCart($closetId: UUID!, $productIds: [UUID!]!) {\n    closetAddToCart(closetId: $closetId, productIds: $productIds) {\n      subtotalPaise\n    }\n  }\n": types.ClosetAddToCartDocument,
    "\n  mutation ClosetLeave($closetId: UUID!) {\n    closetLeave(closetId: $closetId)\n  }\n": types.ClosetLeaveDocument,
    "\n  mutation ClosetInvite($closetId: UUID!, $role: ClosetInviteRole!) {\n    closetInvite(closetId: $closetId, role: $role)\n  }\n": types.ClosetInviteDocument,
    "\n  mutation ClosetInviteRevoke($closetId: UUID!) {\n    closetInviteRevoke(closetId: $closetId)\n  }\n": types.ClosetInviteRevokeDocument,
    "\n  query ShareConfig {\n    publicConfig {\n      webBaseUrl\n    }\n  }\n": types.ShareConfigDocument,
    "\n  mutation ClosetRename($closetId: UUID!, $name: String!) {\n    closetRename(closetId: $closetId, name: $name) {\n      id\n      name\n    }\n  }\n": types.ClosetRenameDocument,
    "\n  mutation ClosetDelete($closetId: UUID!) {\n    closetDelete(closetId: $closetId)\n  }\n": types.ClosetDeleteDocument,
    "\n  query Closets {\n    me {\n      id\n    }\n    closets {\n      id\n      name\n      itemCount\n      members {\n        id\n        firstName\n        role\n      }\n      items {\n        id\n        images {\n          url\n          position\n        }\n      }\n    }\n  }\n": types.ClosetsDocument,
    "\n  mutation ClosetCreate($name: String!) {\n    closetCreate(name: $name) {\n      id\n      name\n    }\n  }\n": types.ClosetCreateDocument,
    "\n  mutation ClosetAddItem($closetIds: [UUID!]!, $productId: UUID!) {\n    closetAddItem(closetIds: $closetIds, productId: $productId) {\n      id\n      itemCount\n    }\n  }\n": types.ClosetAddItemDocument,
    "\n  query ClosetInvitePreview($token: String!) {\n    closetInvitePreview(token: $token) {\n      closetName\n      itemCount\n      previews\n      inviterFirstName\n      memberCount\n      role\n    }\n  }\n": types.ClosetInvitePreviewDocument,
    "\n  mutation ClosetJoin($token: String!) {\n    closetJoin(token: $token) {\n      id\n      name\n    }\n  }\n": types.ClosetJoinDocument,
    "\n  query Diagnostics {\n    serverVersion\n    publicConfig {\n      signInMethods\n    }\n  }\n": types.DiagnosticsDocument,
    "\n  mutation DiagnosticsStartSession {\n    startSession {\n      id\n      role\n    }\n  }\n": types.DiagnosticsStartSessionDocument,
    "\n  query Feed($input: FeedInput!) {\n    feed(input: $input) {\n      slateId\n      products {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        variants {\n          id\n          size\n          pricePaise\n          mrpPaise\n          inStock\n        }\n        minPricePaise\n        buyable\n        externalUrl\n        shareUrl\n        rating {\n          average\n          count\n        }\n        sizeChart {\n          sizeGroup\n          unit\n          columns\n          rows {\n            size\n            values\n          }\n          photoUrl\n        }\n      }\n    }\n  }\n": types.FeedDocument,
    "\n  mutation FeedRestart {\n    feedRestart\n  }\n": types.FeedRestartDocument,
    "\n  query FeedFilterOptions($gender: ProductGender) {\n    feedFilterOptions(gender: $gender) {\n      priceRange {\n        minPaise\n        maxPaise\n      }\n      categories {\n        slug\n        name\n        count\n      }\n      colors\n      materials {\n        name\n        count\n      }\n    }\n  }\n": types.FeedFilterOptionsDocument,
    "\n  query FilterBrands($gender: ProductGender) {\n    stores(gender: $gender, search: \"\") {\n      kind\n      vendorId\n      brand\n      name\n      city\n      logoUrl\n      previewImages\n    }\n  }\n": types.FilterBrandsDocument,
    "\n  mutation SwipeEventsRecord($inputs: [SwipeInput!]!) {\n    swipeEventsRecord(inputs: $inputs) {\n      results {\n        clientEventId\n        status\n        code\n        field\n      }\n    }\n  }\n": types.SwipeEventsRecordDocument,
    "\n  query ViewerGender {\n    me {\n      id\n      gender\n    }\n  }\n": types.ViewerGenderDocument,
    "\n  query LikedProducts($cursor: String, $limit: Int) {\n    likedProducts(cursor: $cursor, limit: $limit) {\n      cursor\n      product {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        variants {\n          id\n          size\n          pricePaise\n          mrpPaise\n          inStock\n        }\n        minPricePaise\n        buyable\n        externalUrl\n      }\n    }\n  }\n": types.LikedProductsDocument,
    "\n  mutation LikeRemove($productId: UUID!) {\n    likeRemove(productId: $productId)\n  }\n": types.LikeRemoveDocument,
    "\n  query LikedCard($id: UUID!) {\n    product(id: $id) {\n      id\n      title\n      brandName\n      vendor {\n        id\n        name\n      }\n      images {\n        url\n        position\n      }\n      variants {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      minPricePaise\n      buyable\n      externalUrl\n      shareUrl\n      rating {\n        average\n        count\n      }\n      sizeChart {\n        sizeGroup\n        unit\n        columns\n        rows {\n          size\n          values\n        }\n        photoUrl\n      }\n    }\n  }\n": types.LikedCardDocument,
    "\n  query Order($id: UUID!) {\n    order(id: $id) {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      vendor {\n        id\n        name\n      }\n      items {\n        id\n        title\n        size\n        imageUrl\n        unitPricePaise\n        quantity\n      }\n      history {\n        status\n        at\n      }\n    }\n  }\n": types.OrderDocument,
    "\n  mutation OrderCancel($id: UUID!) {\n    orderCancel(id: $id) {\n      id\n      status\n      history {\n        status\n        at\n      }\n    }\n  }\n": types.OrderCancelDocument,
    "\n  query Orders($cursor: String, $limit: Int) {\n    orders(cursor: $cursor, limit: $limit) {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      cursor\n      vendor {\n        id\n        name\n      }\n      items {\n        id\n        imageUrl\n        quantity\n      }\n      history {\n        status\n        at\n      }\n    }\n  }\n": types.OrdersDocument,
    "\n  mutation ReturnRequest($orderId: UUID!, $itemIds: [UUID!]!, $reason: String!) {\n    returnRequest(orderId: $orderId, itemIds: $itemIds, reason: $reason) {\n      id\n      status\n      history {\n        status\n        at\n      }\n    }\n  }\n": types.ReturnRequestDocument,
    "\n  query ProductDetails($id: UUID!) {\n    product(id: $id) {\n      id\n      description\n      fabric\n      returnable\n      returnWindowDays\n    }\n  }\n": types.ProductDetailsDocument,
    "\n  query ProductReviews($productId: UUID!, $limit: Int) {\n    productReviews(productId: $productId, limit: $limit) {\n      id\n      body\n      authorFirstName\n      photoUrls\n      approvedAt\n    }\n  }\n": types.ProductReviewsDocument,
    "\n  query Stores($gender: ProductGender, $search: String!) {\n    stores(gender: $gender, search: $search) {\n      kind\n      vendorId\n      brand\n      name\n      genders\n      previewImages\n    }\n  }\n": types.StoresDocument,
    "\n  mutation AccountDelete {\n    accountDelete\n  }\n": types.AccountDeleteDocument,
    "\n  query AccountProbe {\n    me {\n      id\n    }\n  }\n": types.AccountProbeDocument,
    "\n  mutation CompleteSignUp($input: CompleteSignUpInput!) {\n    completeSignUp(input: $input) {\n      id\n      role\n    }\n  }\n": types.CompleteSignUpDocument,
    "\n  query OpenOrders($cursor: String, $limit: Int) {\n    orders(cursor: $cursor, limit: $limit) {\n      id\n      status\n      cursor\n    }\n  }\n": types.OpenOrdersDocument,
    "\n  query ConsentVersions {\n    publicConfig {\n      termsVersion\n      privacyVersion\n    }\n  }\n": types.ConsentVersionsDocument,
    "\n  query MinAppVersion {\n    publicConfig {\n      minAppVersion\n    }\n  }\n": types.MinAppVersionDocument,
    "\n  mutation StartSession {\n    startSession {\n      id\n      role\n    }\n  }\n": types.StartSessionDocument,
};

/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 *
 *
 * @example
 * ```ts
 * const query = graphql(`query GetUser($id: ID!) { user(id: $id) { name } }`);
 * ```
 *
 * The query argument is unknown!
 * Please regenerate the types.
 */
export function graphql(source: string): unknown;

/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query ProfileSummary {\n    me {\n      id\n      firstName\n      email\n    }\n    addresses {\n      id\n    }\n  }\n"): (typeof documents)["\n  query ProfileSummary {\n    me {\n      id\n      firstName\n      email\n    }\n    addresses {\n      id\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Addresses {\n    addresses {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n"): (typeof documents)["\n  query Addresses {\n    addresses {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation AddressUpdate($input: AddressInput!) {\n    addressSave(input: $input) {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n"): (typeof documents)["\n  mutation AddressUpdate($input: AddressInput!) {\n    addressSave(input: $input) {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation AddressCreate($input: AddressInput!) {\n    addressSave(input: $input) {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n"): (typeof documents)["\n  mutation AddressCreate($input: AddressInput!) {\n    addressSave(input: $input) {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n      label\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Serviceability($pincode: String!) {\n    serviceability(pincode: $pincode)\n  }\n"): (typeof documents)["\n  query Serviceability($pincode: String!) {\n    serviceability(pincode: $pincode)\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation AddressDelete($id: UUID!) {\n    addressDelete(id: $id)\n  }\n"): (typeof documents)["\n  mutation AddressDelete($id: UUID!) {\n    addressDelete(id: $id)\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation CartAdd($variantId: UUID!, $quantity: Int!) {\n    cartAdd(variantId: $variantId, quantity: $quantity) {\n      ...BagCart\n    }\n  }\n"): (typeof documents)["\n  mutation CartAdd($variantId: UUID!, $quantity: Int!) {\n    cartAdd(variantId: $variantId, quantity: $quantity) {\n      ...BagCart\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  fragment BagCart on Cart {\n    subtotalPaise\n    lines {\n      id\n      quantity\n      variant {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      product {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        minPricePaise\n        buyable\n        externalUrl\n      }\n    }\n  }\n"): (typeof documents)["\n  fragment BagCart on Cart {\n    subtotalPaise\n    lines {\n      id\n      quantity\n      variant {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      product {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        minPricePaise\n        buyable\n        externalUrl\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Bag {\n    cart {\n      ...BagCart\n    }\n  }\n"): (typeof documents)["\n  query Bag {\n    cart {\n      ...BagCart\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation CartSetQuantity($lineId: UUID!, $quantity: Int!) {\n    cartSetQuantity(lineId: $lineId, quantity: $quantity) {\n      ...BagCart\n    }\n  }\n"): (typeof documents)["\n  mutation CartSetQuantity($lineId: UUID!, $quantity: Int!) {\n    cartSetQuantity(lineId: $lineId, quantity: $quantity) {\n      ...BagCart\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation CartRemove($lineId: UUID!) {\n    cartRemove(lineId: $lineId) {\n      ...BagCart\n    }\n  }\n"): (typeof documents)["\n  mutation CartRemove($lineId: UUID!) {\n    cartRemove(lineId: $lineId) {\n      ...BagCart\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query BagCard($id: UUID!) {\n    product(id: $id) {\n      id\n      title\n      brandName\n      vendor {\n        id\n        name\n      }\n      images {\n        url\n        position\n      }\n      variants {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      minPricePaise\n      buyable\n      externalUrl\n      shareUrl\n      rating {\n        average\n        count\n      }\n      sizeChart {\n        sizeGroup\n        unit\n        columns\n        rows {\n          size\n          values\n        }\n        photoUrl\n      }\n    }\n  }\n"): (typeof documents)["\n  query BagCard($id: UUID!) {\n    product(id: $id) {\n      id\n      title\n      brandName\n      vendor {\n        id\n        name\n      }\n      images {\n        url\n        position\n      }\n      variants {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      minPricePaise\n      buyable\n      externalUrl\n      shareUrl\n      rating {\n        average\n        count\n      }\n      sizeChart {\n        sizeGroup\n        unit\n        columns\n        rows {\n          size\n          values\n        }\n        photoUrl\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query BagSizes {\n    cart {\n      lines {\n        id\n        product {\n          id\n          variants {\n            id\n            size\n            inStock\n            pricePaise\n            mrpPaise\n          }\n          sizeChart {\n            sizeGroup\n            unit\n            columns\n            rows {\n              size\n              values\n            }\n            photoUrl\n          }\n        }\n      }\n    }\n  }\n"): (typeof documents)["\n  query BagSizes {\n    cart {\n      lines {\n        id\n        product {\n          id\n          variants {\n            id\n            size\n            inStock\n            pricePaise\n            mrpPaise\n          }\n          sizeChart {\n            sizeGroup\n            unit\n            columns\n            rows {\n              size\n              values\n            }\n            photoUrl\n          }\n        }\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  fragment CheckoutAttemptFields on CheckoutAttempt {\n    id\n    status\n    reason\n    expiresAt\n    paymentMethod\n    totalPaise\n    lines {\n      productId\n      variantId\n      title\n      size\n      color\n      imageUrl\n      quantity\n      unitPricePaise\n      lineTotalPaise\n    }\n    groups {\n      vendor {\n        id\n        name\n      }\n      subtotalPaise\n      deliveryFeePaise\n      totalPaise\n    }\n    deliveryAddress {\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n    }\n    orders {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      vendor {\n        id\n        name\n      }\n    }\n  }\n"): (typeof documents)["\n  fragment CheckoutAttemptFields on CheckoutAttempt {\n    id\n    status\n    reason\n    expiresAt\n    paymentMethod\n    totalPaise\n    lines {\n      productId\n      variantId\n      title\n      size\n      color\n      imageUrl\n      quantity\n      unitPricePaise\n      lineTotalPaise\n    }\n    groups {\n      vendor {\n        id\n        name\n      }\n      subtotalPaise\n      deliveryFeePaise\n      totalPaise\n    }\n    deliveryAddress {\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n    }\n    orders {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      vendor {\n        id\n        name\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation CheckoutStart($input: CheckoutStartInput!, $idempotencyKey: String!) {\n    checkoutStart(input: $input, idempotencyKey: $idempotencyKey) {\n      ...CheckoutAttemptFields\n    }\n  }\n"): (typeof documents)["\n  mutation CheckoutStart($input: CheckoutStartInput!, $idempotencyKey: String!) {\n    checkoutStart(input: $input, idempotencyKey: $idempotencyKey) {\n      ...CheckoutAttemptFields\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation CheckoutConfirm($attemptId: UUID!) {\n    checkoutConfirm(attemptId: $attemptId) {\n      attempt {\n        ...CheckoutAttemptFields\n      }\n    }\n  }\n"): (typeof documents)["\n  mutation CheckoutConfirm($attemptId: UUID!) {\n    checkoutConfirm(attemptId: $attemptId) {\n      attempt {\n        ...CheckoutAttemptFields\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation CheckoutCancel($attemptId: UUID!) {\n    checkoutCancel(attemptId: $attemptId) {\n      ...CheckoutAttemptFields\n    }\n  }\n"): (typeof documents)["\n  mutation CheckoutCancel($attemptId: UUID!) {\n    checkoutCancel(attemptId: $attemptId) {\n      ...CheckoutAttemptFields\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query CheckoutAttempt($id: UUID!) {\n    checkoutAttempt(id: $id) {\n      ...CheckoutAttemptFields\n    }\n  }\n"): (typeof documents)["\n  query CheckoutAttempt($id: UUID!) {\n    checkoutAttempt(id: $id) {\n      ...CheckoutAttemptFields\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query CheckoutAttemptByKey($idempotencyKey: String!) {\n    checkoutAttemptByKey(idempotencyKey: $idempotencyKey) {\n      ...CheckoutAttemptFields\n    }\n  }\n"): (typeof documents)["\n  query CheckoutAttemptByKey($idempotencyKey: String!) {\n    checkoutAttemptByKey(idempotencyKey: $idempotencyKey) {\n      ...CheckoutAttemptFields\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query CheckoutOptions {\n    publicConfig {\n      paymentMethods\n    }\n  }\n"): (typeof documents)["\n  query CheckoutOptions {\n    publicConfig {\n      paymentMethods\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query CheckoutAddresses {\n    addresses {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n    }\n  }\n"): (typeof documents)["\n  query CheckoutAddresses {\n    addresses {\n      id\n      recipientName\n      phone\n      line1\n      line2\n      landmark\n      city\n      state\n      pincode\n      isDefault\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Closet($id: UUID!) {\n    me {\n      id\n    }\n    closet(id: $id) {\n      id\n      name\n      itemCount\n      members {\n        id\n        firstName\n        role\n      }\n      entries {\n        addedAt\n        addedBy {\n          id\n          firstName\n        }\n        product {\n          id\n          title\n          brandName\n          vendor {\n            id\n            name\n          }\n          images {\n            url\n            position\n          }\n          variants {\n            id\n            size\n            pricePaise\n            mrpPaise\n            inStock\n          }\n          minPricePaise\n          buyable\n          externalUrl\n          shareUrl\n          rating {\n            average\n            count\n          }\n          sizeChart {\n            sizeGroup\n            unit\n            columns\n            rows {\n              size\n              values\n            }\n            photoUrl\n          }\n        }\n      }\n    }\n  }\n"): (typeof documents)["\n  query Closet($id: UUID!) {\n    me {\n      id\n    }\n    closet(id: $id) {\n      id\n      name\n      itemCount\n      members {\n        id\n        firstName\n        role\n      }\n      entries {\n        addedAt\n        addedBy {\n          id\n          firstName\n        }\n        product {\n          id\n          title\n          brandName\n          vendor {\n            id\n            name\n          }\n          images {\n            url\n            position\n          }\n          variants {\n            id\n            size\n            pricePaise\n            mrpPaise\n            inStock\n          }\n          minPricePaise\n          buyable\n          externalUrl\n          shareUrl\n          rating {\n            average\n            count\n          }\n          sizeChart {\n            sizeGroup\n            unit\n            columns\n            rows {\n              size\n              values\n            }\n            photoUrl\n          }\n        }\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetRemoveItem($closetId: UUID!, $productId: UUID!) {\n    closetRemoveItem(closetId: $closetId, productId: $productId) {\n      id\n      itemCount\n    }\n  }\n"): (typeof documents)["\n  mutation ClosetRemoveItem($closetId: UUID!, $productId: UUID!) {\n    closetRemoveItem(closetId: $closetId, productId: $productId) {\n      id\n      itemCount\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetAddToCart($closetId: UUID!, $productIds: [UUID!]!) {\n    closetAddToCart(closetId: $closetId, productIds: $productIds) {\n      subtotalPaise\n    }\n  }\n"): (typeof documents)["\n  mutation ClosetAddToCart($closetId: UUID!, $productIds: [UUID!]!) {\n    closetAddToCart(closetId: $closetId, productIds: $productIds) {\n      subtotalPaise\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetLeave($closetId: UUID!) {\n    closetLeave(closetId: $closetId)\n  }\n"): (typeof documents)["\n  mutation ClosetLeave($closetId: UUID!) {\n    closetLeave(closetId: $closetId)\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetInvite($closetId: UUID!, $role: ClosetInviteRole!) {\n    closetInvite(closetId: $closetId, role: $role)\n  }\n"): (typeof documents)["\n  mutation ClosetInvite($closetId: UUID!, $role: ClosetInviteRole!) {\n    closetInvite(closetId: $closetId, role: $role)\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetInviteRevoke($closetId: UUID!) {\n    closetInviteRevoke(closetId: $closetId)\n  }\n"): (typeof documents)["\n  mutation ClosetInviteRevoke($closetId: UUID!) {\n    closetInviteRevoke(closetId: $closetId)\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query ShareConfig {\n    publicConfig {\n      webBaseUrl\n    }\n  }\n"): (typeof documents)["\n  query ShareConfig {\n    publicConfig {\n      webBaseUrl\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetRename($closetId: UUID!, $name: String!) {\n    closetRename(closetId: $closetId, name: $name) {\n      id\n      name\n    }\n  }\n"): (typeof documents)["\n  mutation ClosetRename($closetId: UUID!, $name: String!) {\n    closetRename(closetId: $closetId, name: $name) {\n      id\n      name\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetDelete($closetId: UUID!) {\n    closetDelete(closetId: $closetId)\n  }\n"): (typeof documents)["\n  mutation ClosetDelete($closetId: UUID!) {\n    closetDelete(closetId: $closetId)\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Closets {\n    me {\n      id\n    }\n    closets {\n      id\n      name\n      itemCount\n      members {\n        id\n        firstName\n        role\n      }\n      items {\n        id\n        images {\n          url\n          position\n        }\n      }\n    }\n  }\n"): (typeof documents)["\n  query Closets {\n    me {\n      id\n    }\n    closets {\n      id\n      name\n      itemCount\n      members {\n        id\n        firstName\n        role\n      }\n      items {\n        id\n        images {\n          url\n          position\n        }\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetCreate($name: String!) {\n    closetCreate(name: $name) {\n      id\n      name\n    }\n  }\n"): (typeof documents)["\n  mutation ClosetCreate($name: String!) {\n    closetCreate(name: $name) {\n      id\n      name\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetAddItem($closetIds: [UUID!]!, $productId: UUID!) {\n    closetAddItem(closetIds: $closetIds, productId: $productId) {\n      id\n      itemCount\n    }\n  }\n"): (typeof documents)["\n  mutation ClosetAddItem($closetIds: [UUID!]!, $productId: UUID!) {\n    closetAddItem(closetIds: $closetIds, productId: $productId) {\n      id\n      itemCount\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query ClosetInvitePreview($token: String!) {\n    closetInvitePreview(token: $token) {\n      closetName\n      itemCount\n      previews\n      inviterFirstName\n      memberCount\n      role\n    }\n  }\n"): (typeof documents)["\n  query ClosetInvitePreview($token: String!) {\n    closetInvitePreview(token: $token) {\n      closetName\n      itemCount\n      previews\n      inviterFirstName\n      memberCount\n      role\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ClosetJoin($token: String!) {\n    closetJoin(token: $token) {\n      id\n      name\n    }\n  }\n"): (typeof documents)["\n  mutation ClosetJoin($token: String!) {\n    closetJoin(token: $token) {\n      id\n      name\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Diagnostics {\n    serverVersion\n    publicConfig {\n      signInMethods\n    }\n  }\n"): (typeof documents)["\n  query Diagnostics {\n    serverVersion\n    publicConfig {\n      signInMethods\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation DiagnosticsStartSession {\n    startSession {\n      id\n      role\n    }\n  }\n"): (typeof documents)["\n  mutation DiagnosticsStartSession {\n    startSession {\n      id\n      role\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Feed($input: FeedInput!) {\n    feed(input: $input) {\n      slateId\n      products {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        variants {\n          id\n          size\n          pricePaise\n          mrpPaise\n          inStock\n        }\n        minPricePaise\n        buyable\n        externalUrl\n        shareUrl\n        rating {\n          average\n          count\n        }\n        sizeChart {\n          sizeGroup\n          unit\n          columns\n          rows {\n            size\n            values\n          }\n          photoUrl\n        }\n      }\n    }\n  }\n"): (typeof documents)["\n  query Feed($input: FeedInput!) {\n    feed(input: $input) {\n      slateId\n      products {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        variants {\n          id\n          size\n          pricePaise\n          mrpPaise\n          inStock\n        }\n        minPricePaise\n        buyable\n        externalUrl\n        shareUrl\n        rating {\n          average\n          count\n        }\n        sizeChart {\n          sizeGroup\n          unit\n          columns\n          rows {\n            size\n            values\n          }\n          photoUrl\n        }\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation FeedRestart {\n    feedRestart\n  }\n"): (typeof documents)["\n  mutation FeedRestart {\n    feedRestart\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query FeedFilterOptions($gender: ProductGender) {\n    feedFilterOptions(gender: $gender) {\n      priceRange {\n        minPaise\n        maxPaise\n      }\n      categories {\n        slug\n        name\n        count\n      }\n      colors\n      materials {\n        name\n        count\n      }\n    }\n  }\n"): (typeof documents)["\n  query FeedFilterOptions($gender: ProductGender) {\n    feedFilterOptions(gender: $gender) {\n      priceRange {\n        minPaise\n        maxPaise\n      }\n      categories {\n        slug\n        name\n        count\n      }\n      colors\n      materials {\n        name\n        count\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query FilterBrands($gender: ProductGender) {\n    stores(gender: $gender, search: \"\") {\n      kind\n      vendorId\n      brand\n      name\n      city\n      logoUrl\n      previewImages\n    }\n  }\n"): (typeof documents)["\n  query FilterBrands($gender: ProductGender) {\n    stores(gender: $gender, search: \"\") {\n      kind\n      vendorId\n      brand\n      name\n      city\n      logoUrl\n      previewImages\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation SwipeEventsRecord($inputs: [SwipeInput!]!) {\n    swipeEventsRecord(inputs: $inputs) {\n      results {\n        clientEventId\n        status\n        code\n        field\n      }\n    }\n  }\n"): (typeof documents)["\n  mutation SwipeEventsRecord($inputs: [SwipeInput!]!) {\n    swipeEventsRecord(inputs: $inputs) {\n      results {\n        clientEventId\n        status\n        code\n        field\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query ViewerGender {\n    me {\n      id\n      gender\n    }\n  }\n"): (typeof documents)["\n  query ViewerGender {\n    me {\n      id\n      gender\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query LikedProducts($cursor: String, $limit: Int) {\n    likedProducts(cursor: $cursor, limit: $limit) {\n      cursor\n      product {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        variants {\n          id\n          size\n          pricePaise\n          mrpPaise\n          inStock\n        }\n        minPricePaise\n        buyable\n        externalUrl\n      }\n    }\n  }\n"): (typeof documents)["\n  query LikedProducts($cursor: String, $limit: Int) {\n    likedProducts(cursor: $cursor, limit: $limit) {\n      cursor\n      product {\n        id\n        title\n        brandName\n        vendor {\n          id\n          name\n        }\n        images {\n          url\n          position\n        }\n        variants {\n          id\n          size\n          pricePaise\n          mrpPaise\n          inStock\n        }\n        minPricePaise\n        buyable\n        externalUrl\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation LikeRemove($productId: UUID!) {\n    likeRemove(productId: $productId)\n  }\n"): (typeof documents)["\n  mutation LikeRemove($productId: UUID!) {\n    likeRemove(productId: $productId)\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query LikedCard($id: UUID!) {\n    product(id: $id) {\n      id\n      title\n      brandName\n      vendor {\n        id\n        name\n      }\n      images {\n        url\n        position\n      }\n      variants {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      minPricePaise\n      buyable\n      externalUrl\n      shareUrl\n      rating {\n        average\n        count\n      }\n      sizeChart {\n        sizeGroup\n        unit\n        columns\n        rows {\n          size\n          values\n        }\n        photoUrl\n      }\n    }\n  }\n"): (typeof documents)["\n  query LikedCard($id: UUID!) {\n    product(id: $id) {\n      id\n      title\n      brandName\n      vendor {\n        id\n        name\n      }\n      images {\n        url\n        position\n      }\n      variants {\n        id\n        size\n        pricePaise\n        mrpPaise\n        inStock\n      }\n      minPricePaise\n      buyable\n      externalUrl\n      shareUrl\n      rating {\n        average\n        count\n      }\n      sizeChart {\n        sizeGroup\n        unit\n        columns\n        rows {\n          size\n          values\n        }\n        photoUrl\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Order($id: UUID!) {\n    order(id: $id) {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      vendor {\n        id\n        name\n      }\n      items {\n        id\n        title\n        size\n        imageUrl\n        unitPricePaise\n        quantity\n      }\n      history {\n        status\n        at\n      }\n    }\n  }\n"): (typeof documents)["\n  query Order($id: UUID!) {\n    order(id: $id) {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      vendor {\n        id\n        name\n      }\n      items {\n        id\n        title\n        size\n        imageUrl\n        unitPricePaise\n        quantity\n      }\n      history {\n        status\n        at\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation OrderCancel($id: UUID!) {\n    orderCancel(id: $id) {\n      id\n      status\n      history {\n        status\n        at\n      }\n    }\n  }\n"): (typeof documents)["\n  mutation OrderCancel($id: UUID!) {\n    orderCancel(id: $id) {\n      id\n      status\n      history {\n        status\n        at\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Orders($cursor: String, $limit: Int) {\n    orders(cursor: $cursor, limit: $limit) {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      cursor\n      vendor {\n        id\n        name\n      }\n      items {\n        id\n        imageUrl\n        quantity\n      }\n      history {\n        status\n        at\n      }\n    }\n  }\n"): (typeof documents)["\n  query Orders($cursor: String, $limit: Int) {\n    orders(cursor: $cursor, limit: $limit) {\n      id\n      number\n      status\n      paymentMethod\n      totalPaise\n      placedAt\n      cursor\n      vendor {\n        id\n        name\n      }\n      items {\n        id\n        imageUrl\n        quantity\n      }\n      history {\n        status\n        at\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation ReturnRequest($orderId: UUID!, $itemIds: [UUID!]!, $reason: String!) {\n    returnRequest(orderId: $orderId, itemIds: $itemIds, reason: $reason) {\n      id\n      status\n      history {\n        status\n        at\n      }\n    }\n  }\n"): (typeof documents)["\n  mutation ReturnRequest($orderId: UUID!, $itemIds: [UUID!]!, $reason: String!) {\n    returnRequest(orderId: $orderId, itemIds: $itemIds, reason: $reason) {\n      id\n      status\n      history {\n        status\n        at\n      }\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query ProductDetails($id: UUID!) {\n    product(id: $id) {\n      id\n      description\n      fabric\n      returnable\n      returnWindowDays\n    }\n  }\n"): (typeof documents)["\n  query ProductDetails($id: UUID!) {\n    product(id: $id) {\n      id\n      description\n      fabric\n      returnable\n      returnWindowDays\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query ProductReviews($productId: UUID!, $limit: Int) {\n    productReviews(productId: $productId, limit: $limit) {\n      id\n      body\n      authorFirstName\n      photoUrls\n      approvedAt\n    }\n  }\n"): (typeof documents)["\n  query ProductReviews($productId: UUID!, $limit: Int) {\n    productReviews(productId: $productId, limit: $limit) {\n      id\n      body\n      authorFirstName\n      photoUrls\n      approvedAt\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query Stores($gender: ProductGender, $search: String!) {\n    stores(gender: $gender, search: $search) {\n      kind\n      vendorId\n      brand\n      name\n      genders\n      previewImages\n    }\n  }\n"): (typeof documents)["\n  query Stores($gender: ProductGender, $search: String!) {\n    stores(gender: $gender, search: $search) {\n      kind\n      vendorId\n      brand\n      name\n      genders\n      previewImages\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation AccountDelete {\n    accountDelete\n  }\n"): (typeof documents)["\n  mutation AccountDelete {\n    accountDelete\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query AccountProbe {\n    me {\n      id\n    }\n  }\n"): (typeof documents)["\n  query AccountProbe {\n    me {\n      id\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation CompleteSignUp($input: CompleteSignUpInput!) {\n    completeSignUp(input: $input) {\n      id\n      role\n    }\n  }\n"): (typeof documents)["\n  mutation CompleteSignUp($input: CompleteSignUpInput!) {\n    completeSignUp(input: $input) {\n      id\n      role\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query OpenOrders($cursor: String, $limit: Int) {\n    orders(cursor: $cursor, limit: $limit) {\n      id\n      status\n      cursor\n    }\n  }\n"): (typeof documents)["\n  query OpenOrders($cursor: String, $limit: Int) {\n    orders(cursor: $cursor, limit: $limit) {\n      id\n      status\n      cursor\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query ConsentVersions {\n    publicConfig {\n      termsVersion\n      privacyVersion\n    }\n  }\n"): (typeof documents)["\n  query ConsentVersions {\n    publicConfig {\n      termsVersion\n      privacyVersion\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  query MinAppVersion {\n    publicConfig {\n      minAppVersion\n    }\n  }\n"): (typeof documents)["\n  query MinAppVersion {\n    publicConfig {\n      minAppVersion\n    }\n  }\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n  mutation StartSession {\n    startSession {\n      id\n      role\n    }\n  }\n"): (typeof documents)["\n  mutation StartSession {\n    startSession {\n      id\n      role\n    }\n  }\n"];

export function graphql(source: string) {
  return (documents as any)[source] ?? {};
}

export type DocumentType<TDocumentNode extends DocumentNode<any, any>> = TDocumentNode extends DocumentNode<  infer TType,  any>  ? TType  : never;