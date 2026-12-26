import { useNavigation } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  Image,
  StyleSheet,
  TouchableOpacity,
  Dimensions,
  SafeAreaView,
  TouchableWithoutFeedback,
  ActivityIndicator,
  TextInput,
  BackHandler,
  ScrollView,
} from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import AddressList from '../components/AddressList';
import { decrementCart, finishCartUpdate, setCartCount, startCartUpdate } from '../store/cartSlice';
import ProductCard from '../components/Productcard';
import TextIconPressButton from '../components/TextIconPressButton';
import SelectClosetSheet from '../components/SelectClosetSheet';
import { API_BASE_URL } from '../config/api';

// Checkout steps, in order. Buying is cash on delivery: placing the order
// emails each brand the address, phone, product and size.
const STEPS = ['cart', 'address', 'review', 'placed'];

// The server sends unit_price, the number the order is charged at. Older
// servers only send display strings ("₹1,299", "RS. 5,900.00"): take the
// first number in them. Stripping every non-digit turned "RS. 5,900.00"
// into 0.59.
const priceOf = (item) => {
  const fromServer = parseFloat(item.unit_price);
  if (!isNaN(fromServer)) return fromServer;
  const match = String(item.price || '').match(/\d[\d,]*(?:\.\d+)?/);
  const price = match ? parseFloat(match[0].replace(/,/g, '')) : NaN;
  return isNaN(price) ? 0 : price;
};

const rupees = (amount) =>
  `₹${Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const digitsOnly = (text) => String(text || '').replace(/\D/g, '');

const CartScreen = ({closets, setClosets}) => {
  const user = useSelector((state) => state.auth.user);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const [cartItems, setCartItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState('cart');
  const [addresses, setaddresses] = useState([]);
  const [addingnewadd, setaddingnewadd] = useState(false);
  const [selectedAddress, setSelectedAddress] = useState(null);
  const [address, setAddress] = useState({
    address_line: '',
    landmark: '',
    city: '',
    state: '',
    pincode: '',
  });
  const [phone, setPhone] = useState(user?.phone_number || '');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [placedOrder, setPlacedOrder] = useState(null);
  const [showprod, setshowprod] = useState();
  const closetRef = useRef();
  const [saving, setsaving] = useState(null);

  useEffect(() => {
    if (saving && closetRef.current) {
      closetRef.current.open();
    }
  }, [saving]);

  const closeSheet = () => {
    setsaving(null);
  };

  const getCart = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/v1/cart/${user.user_id}/`);
      const returnedData = await response.json();
      const items = (returnedData.items || []).map((item) => ({ ...item, quantity: item.quantity || 1 }));
      setCartItems(items);
      dispatch(setCartCount(items.length));
    } catch (error) {
      console.log('Could not load the bag', error);
    } finally {
      setLoading(false);
    }
  };

  const getAddresses = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/v1/address/${user.user_id}/`);
      const returnedData = await response.json();
      const list = returnedData.addresses || [];
      setaddresses(list);
      setaddingnewadd(list.length === 0);
    } catch (error) {
      setaddingnewadd(true);
    }
  };

  useEffect(() => {
    getCart();
    if (user?.name) getAddresses();
    // Load once when the bag opens; both loaders are re-created every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android back walks back through the checkout steps before leaving the bag.
  const goBackRef = useRef(null);
  useEffect(() => {
    if (step === 'cart') return undefined;
    const onBack = () => {
      goBackRef.current?.();
      return true;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [step]);

  const goBack = () => {
    setErrorMsg('');
    if (step === 'placed') {
      setPlacedOrder(null);
      setStep('cart');
      return;
    }
    const index = STEPS.indexOf(step);
    setStep(STEPS[Math.max(0, index - 1)]);
  };
  goBackRef.current = goBack;

  const removeItem = async (item_id) => {
    dispatch(startCartUpdate());
    setCartItems((prev) => prev.filter((item) => item.item_id !== item_id));
    try {
      await fetch(`${API_BASE_URL}/v1/cart/remove/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: user.user_id, item_id: item_id }),
      });
    } finally {
      dispatch(decrementCart());
      dispatch(finishCartUpdate());
    }
  };

  const pickSize = async (item_id, size) => {
    const previous = cartItems.find((item) => item.item_id === item_id)?.size;
    setCartItems((prev) => prev.map((item) => (item.item_id === item_id ? { ...item, size } : item)));
    try {
      const response = await fetch(`${API_BASE_URL}/v1/cart/set-size/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: user.user_id, item_id, size }),
      });
      if (!response.ok) throw new Error(`set-size ${response.status}`);
    } catch (error) {
      console.log('Could not save the size', error);
      setCartItems((prev) => prev.map((item) => (item.item_id === item_id ? { ...item, size: previous } : item)));
    }
  };

  const total = cartItems.reduce((sum, item) => sum + priceOf(item) * (item.quantity || 1), 0);
  const missingSizes = cartItems.filter((item) => !item.size).length;
  const isGuest = !user?.name;

  const saveNewAddress = async () => {
    const body = {
      user_id: user.user_id,
      address_line: address.address_line.trim(),
      city: address.city.trim(),
      state: address.state.trim(),
      pincode: address.pincode.trim(),
      landmark: address.landmark.trim(),
    };
    if (!body.address_line || !body.city || !body.state || digitsOnly(body.pincode).length !== 6) {
      throw new Error('Fill in the address, city, state and a 6-digit pincode.');
    }
    const response = await fetch(`${API_BASE_URL}/v1/address/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error('Could not save the address. Try again.');
    const created = await response.json();
    setaddresses((prev) => [...prev, created]);
    setaddingnewadd(false);
    return created;
  };

  const placeOrder = async () => {
    const response = await fetch(`${API_BASE_URL}/v1/order/cod/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: user.user_id,
        name: user.name,
        phone: phone.trim(),
        address_id: selectedAddress.address_id,
        items: cartItems.map((item) => ({
          item_id: item.item_id,
          size: item.size,
          quantity: item.quantity || 1,
        })),
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not place the order. Try again.');
    return data;
  };

  const handleCheckout = async () => {
    setErrorMsg('');
    if (step === 'cart') {
      if (isGuest) {
        // The bag (and likes and closets) move into the account at sign-in.
        navigation.navigate('Auth');
        return;
      }
      if (missingSizes > 0) return;
      getAddresses();
      setStep('address');
      return;
    }

    setBusy(true);
    try {
      if (step === 'address') {
        if (digitsOnly(phone).length < 10) {
          throw new Error('Add a 10-digit phone number. The brand calls it to confirm the order.');
        }
        const chosen = addingnewadd ? await saveNewAddress() : selectedAddress;
        if (!chosen) throw new Error('Choose a delivery address.');
        setSelectedAddress(chosen);
        setStep('review');
      } else if (step === 'review') {
        const result = await placeOrder();
        setPlacedOrder(result);
        setStep('placed');
        getCart();
      } else if (step === 'placed') {
        setPlacedOrder(null);
        setStep('cart');
      }
    } catch (error) {
      setErrorMsg(error.message);
      // If the order went through but the answer was lost, the bag is
      // already empty on the server: show that instead of the stale bag.
      if (step === 'review') getCart();
    } finally {
      setBusy(false);
    }
  };

  const buttonLabel = () => {
    if (step === 'cart') {
      if (isGuest) return 'Sign in to buy';
      if (missingSizes > 0) return `Pick a size for ${missingSizes} item${missingSizes > 1 ? 's' : ''}`;
      return `Buy · ${rupees(total)}`;
    }
    if (step === 'address') return 'Continue';
    if (step === 'review') return `Place order · ${rupees(total)}`;
    return 'Done';
  };

  const buttonDisabled = busy || (step === 'cart' && !isGuest && missingSizes > 0);

  const renderItem = ({ item }) => (
    <View testID="bag-item" collapsable={false} style={styles.card}>
      <TouchableWithoutFeedback onPress={() => { setshowprod(item); }}>
        <Image
          source={{ uri: `${API_BASE_URL}/v1/items/getimage?url=${encodeURIComponent(item.image_url)}` }}
          style={styles.image}
        />
      </TouchableWithoutFeedback>
      <View style={styles.info}>
        <Text style={styles.title}>{item.store}</Text>
        <Text testID="bag-item-title" style={styles.brand}>
          {item.title.split('-')[0].length > 16
            ? item.title.split('-')[0].slice(0, 16) + '...'
            : item.title.split('-')[0]}
        </Text>
        <Text style={styles.price}>
          {item.price}
          {(item.quantity || 1) > 1 ? `  × ${item.quantity}` : ''}
        </Text>
        <Text testID="bag-item-size" style={[styles.sizeLabel, !item.size && styles.sizeMissing]}>
          {item.size ? `Size: ${item.size}` : 'Size: not selected'}
        </Text>
        <View style={styles.sizeRow}>
          {(item.sizes || []).map((size) => (
            <TouchableOpacity
              key={size}
              testID={`bag-size-${size}`}
              accessibilityRole="button"
              accessibilityState={{ selected: item.size === size }}
              onPress={() => pickSize(item.item_id, size)}
              style={[styles.sizeChip, item.size === size && styles.sizeChipActive]}
            >
              <Text style={[styles.sizeChipText, item.size === size && styles.sizeChipTextActive]}>{size}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <TextIconPressButton
          text="Move to Closet"
          iconSource={require('../assets/images/follow.png')}
          onPress={() => { setsaving(item); }}
        />

        <TouchableOpacity
          testID="bag-remove"
          accessibilityLabel="Remove from bag"
          onPress={() => removeItem(item.item_id)}
          style={styles.trashBtn}
        >
          <Text style={styles.trashIcon}>✕</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const addressText = (a) =>
    a ? [a.address_line, a.landmark, a.city, a.state, a.pincode].filter(Boolean).join(', ') : '';

  const renderAddressStep = () => (
    <ScrollView style={styles.addressForm} keyboardShouldPersistTaps="handled">
      <View style={styles.rowBetween}>
        <Text testID="address-form-title" style={styles.inputLabel}>{!addingnewadd ? 'Deliver to' : 'Add Address'}</Text>
        {addresses.length > 0 && (
          <TouchableWithoutFeedback onPress={() => { setaddingnewadd(!addingnewadd); setSelectedAddress(null); }}>
            <View style={styles.addressButton}>
              <Text style={styles.checkoutText}>{!addingnewadd ? 'Add Address' : 'Saved addresses'}</Text>
            </View>
          </TouchableWithoutFeedback>
        )}
      </View>
      {addingnewadd ? (
        <>
          <TextInput
            testID="address-line"
            style={styles.inputBox}
            placeholder="e.g. Flat no, Street, Area"
            placeholderTextColor="grey"
            value={address.address_line}
            onChangeText={(text) => setAddress({ ...address, address_line: text })}
          />
          <Text style={styles.inputLabel}>Landmark</Text>
          <TextInput
            testID="address-landmark"
            style={styles.inputBox}
            placeholder="e.g. Near Iscon Mall"
            placeholderTextColor="grey"
            value={address.landmark}
            onChangeText={(text) => setAddress({ ...address, landmark: text })}
          />
          <Text style={styles.inputLabel}>City</Text>
          <TextInput
            testID="address-city"
            style={styles.inputBox}
            placeholder="e.g. Ahmedabad"
            placeholderTextColor="grey"
            value={address.city}
            onChangeText={(text) => setAddress({ ...address, city: text })}
          />
          <Text style={styles.inputLabel}>State</Text>
          <TextInput
            testID="address-state"
            style={styles.inputBox}
            placeholder="e.g. Gujarat"
            placeholderTextColor="grey"
            value={address.state}
            onChangeText={(text) => setAddress({ ...address, state: text })}
          />
          <Text style={styles.inputLabel}>Pincode</Text>
          <TextInput
            testID="address-pincode"
            style={styles.inputBox}
            placeholder="e.g. 380015"
            placeholderTextColor="grey"
            keyboardType="number-pad"
            maxLength={6}
            value={address.pincode}
            onChangeText={(text) => setAddress({ ...address, pincode: text })}
          />
        </>
      ) : (
        // AddressList builds its animations from the first list it gets, so
        // remount it whenever the list changes.
        <AddressList
          key={addresses.map((a) => a.address_id).join(',')}
          addressList={addresses}
          setSelectedAddress={setSelectedAddress}
        />
      )}
      <Text style={styles.inputLabel}>Phone number</Text>
      <TextInput
        testID="address-phone"
        style={styles.inputBox}
        placeholder="The brand calls this to confirm"
        placeholderTextColor="grey"
        keyboardType="phone-pad"
        value={phone}
        onChangeText={setPhone}
      />
      <View style={{ height: 40 }} />
    </ScrollView>
  );

  const renderReviewStep = () => (
    <ScrollView style={styles.addressForm}>
      <Text style={styles.sectionTitle}>Deliver to</Text>
      <View style={styles.reviewBox}>
        <Text style={styles.reviewStrong}>{user?.name}</Text>
        <Text style={styles.reviewText}>{addressText(selectedAddress)}</Text>
        <Text style={styles.reviewMuted}>{phone}</Text>
      </View>

      <Text style={styles.sectionTitle}>Payment</Text>
      <View style={styles.reviewBox}>
        <Text style={styles.reviewStrong}>Cash on delivery</Text>
        <Text style={styles.reviewMuted}>Pay when your order arrives.</Text>
      </View>

      <Text style={styles.sectionTitle}>Items</Text>
      <View style={styles.reviewBox}>
        {cartItems.map((item) => (
          <View key={item.item_id} style={styles.rowBetween}>
            <Text style={[styles.reviewText, { flex: 1 }]} numberOfLines={1}>
              {item.title.split('-')[0]} · {item.size} × {item.quantity || 1}
            </Text>
            <Text style={styles.reviewText}>{rupees(priceOf(item) * (item.quantity || 1))}</Text>
          </View>
        ))}
        <View style={[styles.rowBetween, { marginTop: 10 }]}>
          <Text style={styles.reviewStrong}>Total</Text>
          <Text style={styles.reviewStrong}>{rupees(total)}</Text>
        </View>
      </View>
      <Text style={styles.reviewMuted}>
        Each brand gets your order by email and calls you to confirm it before delivery.
      </Text>
      <View style={{ height: 40 }} />
    </ScrollView>
  );

  const renderPlacedStep = () => (
    <ScrollView style={styles.addressForm}>
      <Text testID="order-placed" style={styles.placedTitle}>Your order is placed!</Text>
      <Text style={styles.reviewText}>
        Pay {rupees(placedOrder?.total_amount || 0)} in cash when it arrives. The brand will call you to confirm.
      </Text>
      {(placedOrder?.orders || []).map((order) => (
        <View key={order.order_id} style={[styles.reviewBox, { marginTop: 14 }]}>
          <Text style={styles.reviewMuted}>{order.order_number}</Text>
          <Text style={styles.reviewStrong}>{order.store}</Text>
          {order.lines.map((line) => (
            <Text key={line.item_id} style={styles.reviewText}>
              {line.title.split('-')[0]} · {line.size} × {line.quantity}
            </Text>
          ))}
          <Text style={styles.reviewText}>{rupees(order.total_amount)}</Text>
        </View>
      ))}
    </ScrollView>
  );

  const renderStep = () => {
    if (step === 'address') return renderAddressStep();
    if (step === 'review') return renderReviewStep();
    if (step === 'placed') return renderPlacedStep();
    return (
      <FlatList
        data={cartItems}
        keyExtractor={(item) => item.item_id}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      />
    );
  };

  const showFooter = !loading && (step !== 'cart' || cartItems.length > 0);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        {step !== 'cart' && step !== 'placed' && (
          <TouchableOpacity testID="bag-back" accessibilityLabel="Back" onPress={goBack} style={styles.backBtn}>
            <Text style={styles.backText}>‹ Back</Text>
          </TouchableOpacity>
        )}
        <Text testID="bag-header" style={styles.header}>
          {step === 'address' ? 'Delivery' : step === 'review' ? 'Review order' : 'My Bag'}
        </Text>
      </View>

      {loading ? (
        Array(3)
          .fill(0)
          .map((_, index) => (
            <View key={index} style={styles.card}>
              <View style={[styles.image, { backgroundColor: '#e0e0e0' }]} />
              <View style={styles.info}>
                <View style={[styles.skeletonLine, { width: 100, height: 18 }]} />
                <View style={[styles.skeletonLine, { width: 80 }]} />
                <View style={[styles.skeletonLine, { width: 60, marginBottom: 0 }]} />
              </View>
            </View>
          ))
      ) : step === 'cart' && cartItems.length === 0 ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', marginBottom: 300 }}>
          <Image source={require('../assets/images/shopping-bag.png')} style={{ width: 150, height: 150, marginBottom: 20 }} />
          <Text testID="bag-empty" style={{ fontSize: 18, color: 'black', marginBottom: 8 }}>Empty Bag Alert!</Text>
          <Text style={{ fontSize: 15, color: '#888' }}>Swipe up on anything you want to buy</Text>
        </View>
      ) : (
        renderStep()
      )}

      {showFooter && (
        <>
          {step === 'cart' && (
            <View style={styles.subtotalContainer}>
              <Text style={styles.subtotalLabel}>Total:</Text>
              <Text style={styles.subtotalValue}>{rupees(total)}</Text>
            </View>
          )}
          {!!errorMsg && <Text testID="bag-error" style={styles.errorText}>{errorMsg}</Text>}
          <TouchableWithoutFeedback testID="bag-checkout" disabled={buttonDisabled} onPress={handleCheckout}>
            <View style={[styles.checkoutButton, buttonDisabled && styles.checkoutButtonDisabled]}>
              {busy ? (
                <ActivityIndicator size="small" color="white" />
              ) : (
                <Text style={styles.checkoutText}>{buttonLabel()}</Text>
              )}
            </View>
          </TouchableWithoutFeedback>
        </>
      )}

      {showprod && (<ProductCard item={showprod} visible={!!showprod} onClose={() => setshowprod(null)} />)}
      {saving && (
        <SelectClosetSheet
          ref={closetRef}
          itemId={saving?.item_id}
          movetonext={closeSheet}
          closeSheet={closeSheet}
          itemimage={saving?.image_url}
          closets={closets}
          setclosets={setClosets}
        />
      )}
    </SafeAreaView>
  );
};

export default CartScreen;

const { width } = Dimensions.get('window');

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'whitesmoke',
    width: width,
    paddingBottom: 70,
  },
  headerRow: {
    backgroundColor: 'white',
    paddingTop: 50,
    justifyContent: 'center',
  },
  header: {
    fontSize: 35,
    fontFamily: 'STIXTwoTextBold',
    textAlign: 'center',
    color: 'black',
  },
  backBtn: {
    position: 'absolute',
    left: 16,
    bottom: 8,
    zIndex: 2,
    padding: 4,
  },
  backText: {
    fontSize: 16,
    color: 'black',
  },
  addressForm: {
    padding: 20,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  inputLabel: {
    fontSize: 14,
    color: '#555',
    marginBottom: 6,
    marginTop: 12,
  },
  inputBox: {
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 10,
    fontSize: 16,
    color: 'black',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: 'black',
    marginTop: 16,
    marginBottom: 8,
  },
  reviewBox: {
    backgroundColor: 'white',
    borderRadius: 14,
    padding: 14,
    marginBottom: 6,
  },
  reviewStrong: {
    fontSize: 16,
    fontWeight: '600',
    color: 'black',
  },
  reviewText: {
    fontSize: 15,
    color: '#333',
    marginTop: 4,
  },
  reviewMuted: {
    fontSize: 13,
    color: '#777',
    marginTop: 4,
  },
  placedTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: 'black',
    marginBottom: 8,
  },
  listContent: {
    paddingBottom: 0,
  },
  card: {
    flexDirection: 'row',
    backgroundColor: 'white',
    width: '100%',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  image: {
    width: 130,
    height: 190,
    borderRadius: 14,
  },
  info: {
    flex: 1,
    marginLeft: 16,
    justifyContent: 'center',
    position: 'relative',
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
    color: 'black',
    textTransform: 'capitalize',
    paddingRight: 24,
  },
  brand: {
    fontSize: 14,
    color: '#888',
    marginTop: 4,
  },
  price: {
    fontSize: 16,
    color: '#333',
    marginTop: 6,
    fontWeight: '500',
  },
  sizeLabel: {
    fontSize: 13,
    color: '#555',
    marginTop: 6,
  },
  sizeMissing: {
    color: '#A0410D',
    fontWeight: '600',
  },
  sizeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
    marginBottom: 6,
  },
  sizeChip: {
    minWidth: 34,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#bbb',
    alignItems: 'center',
    backgroundColor: 'white',
  },
  sizeChipActive: {
    borderColor: 'black',
    backgroundColor: 'black',
  },
  sizeChipText: {
    fontSize: 13,
    color: 'black',
  },
  sizeChipTextActive: {
    color: 'white',
    fontWeight: '700',
  },
  skeletonLine: {
    height: 14,
    backgroundColor: '#e0e0e0',
    borderRadius: 4,
    marginBottom: 8,
  },
  trashBtn: {
    position: 'absolute',
    top: 0,
    right: 0,
    padding: 6,
  },
  trashIcon: {
    fontSize: 14,
  },
  subtotalContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    width: '100%',
  },
  subtotalLabel: {
    fontSize: 18,
    fontWeight: '600',
    color: '#333',
  },
  subtotalValue: {
    fontSize: 18,
    fontWeight: '700',
    color: 'black',
  },
  errorText: {
    color: '#A0410D',
    fontSize: 14,
    marginHorizontal: 20,
    marginBottom: 8,
  },
  checkoutButton: {
    backgroundColor: 'black',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 10,
    marginLeft: 20,
    marginRight: 20,
    marginTop: 6,
    alignItems: 'center',

    // Shadow for iOS
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.2,
    shadowRadius: 4,

    // Elevation for Android
    elevation: 5,
  },
  checkoutButtonDisabled: {
    backgroundColor: '#9a9a9a',
  },
  addressButton: {
    backgroundColor: 'black',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 10,
    marginLeft: 20,
    marginBottom: 10,
    alignItems: 'center',
  },
  checkoutText: {
    color: 'white',
    fontSize: 14,
    fontWeight: '600',
  },
});
