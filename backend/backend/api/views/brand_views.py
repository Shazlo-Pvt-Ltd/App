from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from rest_framework.decorators import api_view
from rest_framework import status
from django.contrib.auth.hashers import make_password, check_password
from django.db import DataError, IntegrityError, transaction
from ..models.brand_model import Brand
from ..utils.request_input import read_json_object

@csrf_exempt
@api_view(['POST'])
def brand_signup(request):
    data = read_json_object(request.body)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON'}, status=400)

    required_fields = ['poc_name', 'email', 'phone', 'password', 'brand_name']
    for field in required_fields:
        if field not in data or not data[field]:
            return JsonResponse({'error': f'{field} is required'}, status=400)
    if not isinstance(data['password'], str):
        return JsonResponse({'error': 'password must be text'}, status=400)

    if Brand.objects.filter(email=data['email']).exists():
        return JsonResponse({'error': 'Email already exists'}, status=400)

    try:
        with transaction.atomic():
            brand = Brand.objects.create(
                poc_name=data['poc_name'],
                email=data['email'],
                phone=data['phone'],
                password=make_password(data['password']),
                brand_name=data['brand_name'],
                address=data.get('address', ''),
                store_logo_url=data.get('store_logo_url', ''),
                store_banner_url=data.get('store_banner_url', ''),
                bank_account_number=data.get('bank_account_number', ''),
                ifsc_code=data.get('ifsc_code', ''),
                upi_id=data.get('upi_id', ''),
            )
    except IntegrityError:
        # The same email was registered between the check above and this insert.
        return JsonResponse({'error': 'Email already exists'}, status=400)
    except DataError:
        return JsonResponse({'error': 'A field is too long'}, status=400)

    brand_data = {
        "id": brand.brand_id,
        "poc_name": brand.poc_name,
        "email": brand.email,
        "phone": brand.phone,
        "brand_name": brand.brand_name,
        "address": brand.address,
        "store_logo_url": brand.store_logo_url,
        "store_banner_url": brand.store_banner_url,
        "bank_account_number": brand.bank_account_number,
        "ifsc_code": brand.ifsc_code,
        "upi_id": brand.upi_id,
        "created_at": brand.created_at.isoformat(),
        "updated_at": brand.updated_at.isoformat()
    }

    return JsonResponse({'message': 'Signup successful', 'brand': brand_data}, status=201)

@csrf_exempt
@api_view(['POST'])
def brand_login(request):
    data = read_json_object(request.body)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON'}, status=400)
    email = data.get('email')
    password = data.get('password')

    if not email or not password:
        return JsonResponse({'error': 'Email and password are required'}, status=400)
    if not isinstance(password, str):
        return JsonResponse({'error': 'Invalid credentials'}, status=401)

    try:
        brand = Brand.objects.get(email=email)
    except Brand.DoesNotExist:
        return JsonResponse({'error': 'Invalid credentials'}, status=401)

    if not check_password(password, brand.password):
        return JsonResponse({'error': 'Invalid credentials'}, status=401)

    return JsonResponse({'message': 'Login successful', 'brand_id': str(brand.brand_id)}, status=200)
