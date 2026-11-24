"""Each test tries to break a database rule and checks that Postgres refuses.

The rules live in the migrations, not just in Python, so a bug in a service
cannot write bad data.
"""

import pytest
from django.db import DataError, IntegrityError, connection, transaction

from shazlo.users.models import Consent, SocialIdentity, User, UserProfile
from shazlo.users.tests.factories import AddressFactory, DeviceFactory, UserFactory


def make_user(**fields: object) -> User:
    return UserFactory.create(**fields)


@pytest.mark.django_db
class TestUser:
    def test_new_users_are_not_guests_by_default(self) -> None:
        assert make_user().is_guest is False

    def test_two_users_may_have_no_phone(self) -> None:
        make_user(phone=None)
        make_user(phone=None)  # does not raise

    def test_a_phone_number_belongs_to_one_user(self) -> None:
        make_user(phone="+919876543210")
        with pytest.raises(IntegrityError), transaction.atomic():
            make_user(phone="+919876543210")

    @pytest.mark.parametrize("bad", ["9876543210", "+0123456789", "+91 98765 43210", "+12"])
    def test_phone_must_be_e164(self, bad: str) -> None:
        with pytest.raises(IntegrityError), transaction.atomic():
            make_user(phone=bad)

    def test_email_is_unique_ignoring_case(self) -> None:
        make_user(email="Asha@Example.test")
        with pytest.raises(IntegrityError), transaction.atomic():
            make_user(email="asha@example.test")

    def test_guests_with_empty_email_do_not_collide(self) -> None:
        make_user(email="", is_guest=True)
        make_user(email="", is_guest=True)  # does not raise

    def test_two_users_may_have_no_external_auth_id(self) -> None:
        make_user(external_auth_id=None)
        make_user(external_auth_id=None)  # does not raise

    def test_a_provider_id_belongs_to_one_user(self) -> None:
        make_user(external_auth_id="uid-1")
        with pytest.raises(IntegrityError), transaction.atomic():
            make_user(external_auth_id="uid-1")

    def test_provider_ids_are_case_sensitive_like_firebases(self) -> None:
        make_user(external_auth_id="AbC123")
        make_user(external_auth_id="abc123")  # a different person, does not raise

    def test_a_provider_id_cannot_be_blank(self) -> None:
        with pytest.raises(IntegrityError), transaction.atomic():
            make_user(external_auth_id="")

    def test_a_provider_id_has_a_length_limit(self) -> None:
        make_user(external_auth_id="x" * 128)  # Firebase's own maximum
        with pytest.raises(DataError), transaction.atomic():
            make_user(external_auth_id="x" * 129)

    def test_clearing_the_id_after_a_deletion_lets_it_be_used_again(self) -> None:
        old = make_user(external_auth_id="uid-1")
        User.objects.filter(pk=old.pk).update(external_auth_id=None)
        make_user(external_auth_id="uid-1")  # does not raise

    def test_looking_a_user_up_by_provider_id_uses_the_unique_index(self) -> None:
        """The lookup runs for every request that misses the cache, so it must be an index
        lookup. Sequential scans are switched off so a tiny test table cannot hide a
        predicate the index cannot serve."""
        make_user(external_auth_id="uid-1")
        with connection.cursor() as cursor:
            cursor.execute("SET LOCAL enable_seqscan = off")
            cursor.execute(
                "EXPLAIN SELECT id FROM users_user WHERE external_auth_id = %s", ["uid-1"]
            )
            plan = "\n".join(row[0] for row in cursor.fetchall())
        assert "user_external_auth_id_unique_when_set" in plan, plan


@pytest.mark.django_db
class TestUserProfile:
    def test_one_profile_per_user_with_defaults(self) -> None:
        user = make_user()
        profile = UserProfile.objects.create(user=user)
        assert profile.gender == "unspecified"
        assert profile.rewards_balance == 0
        with pytest.raises(IntegrityError), transaction.atomic():
            UserProfile.objects.create(user=user)

    def test_counters_cannot_be_negative(self) -> None:
        with pytest.raises(IntegrityError), transaction.atomic():
            UserProfile.objects.create(user=make_user(), rewards_balance=-1)

    def test_the_database_refuses_a_birth_year_before_1900(self) -> None:
        with pytest.raises(IntegrityError), transaction.atomic():
            UserProfile.objects.create(user=make_user(), birth_year=1899)
        assert UserProfile.objects.create(user=make_user(), birth_year=1900).birth_year == 1900


@pytest.mark.django_db
class TestAddress:
    def test_only_one_default_address_per_user(self) -> None:
        user = make_user()
        AddressFactory.create(user=user, is_default=True)
        AddressFactory.create(user=user, is_default=False)  # fine
        with pytest.raises(IntegrityError), transaction.atomic():
            AddressFactory.create(user=user, is_default=True)

    def test_different_users_may_each_have_a_default(self) -> None:
        AddressFactory.create(is_default=True)
        AddressFactory.create(is_default=True)  # does not raise

    @pytest.mark.parametrize("bad", ["38000", "3800099", "038000", "38000A"])
    def test_pincode_must_be_six_digits(self, bad: str) -> None:
        # Too long: refused by the column size (DataError). The rest: by the CHECK (IntegrityError).
        with pytest.raises((IntegrityError, DataError)), transaction.atomic():
            AddressFactory.create(pincode=bad)

    def test_phone_must_be_e164(self) -> None:
        with pytest.raises(IntegrityError), transaction.atomic():
            AddressFactory.create(phone="98765")

    def test_deleting_a_user_deletes_their_addresses(self) -> None:
        address = AddressFactory.create()
        address.user.delete()
        assert not type(address).objects.filter(pk=address.pk).exists()


@pytest.mark.django_db
class TestDevice:
    def test_a_push_token_belongs_to_one_device(self) -> None:
        DeviceFactory.create(push_token="abc")
        with pytest.raises(IntegrityError), transaction.atomic():
            DeviceFactory.create(push_token="abc")


@pytest.mark.django_db
class TestSocialIdentity:
    def test_a_provider_account_links_to_one_user(self) -> None:
        SocialIdentity.objects.create(user=make_user(), provider="google", subject="g-1")
        with pytest.raises(IntegrityError), transaction.atomic():
            SocialIdentity.objects.create(user=make_user(), provider="google", subject="g-1")

    def test_the_same_user_may_link_different_subjects(self) -> None:
        user = make_user()
        SocialIdentity.objects.create(user=user, provider="google", subject="g-1")
        SocialIdentity.objects.create(user=user, provider="google", subject="g-2")


@pytest.mark.django_db
class TestConsent:
    def test_consent_records_the_document_version(self) -> None:
        consent = Consent.objects.create(user=make_user(), kind="terms", version="2026-10-01")
        assert consent.accepted_at is not None
        assert consent.version == "2026-10-01"
