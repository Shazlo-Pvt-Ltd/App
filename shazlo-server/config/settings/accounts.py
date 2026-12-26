from config.env import env

# The terms and privacy policy versions a person must accept to sign up. The app reads them
# from `publicConfig` and sends them back with `completeSignUp`; any other version is refused
# (`consent_outdated`), so a stale app cannot record consent to text it never showed. Change
# them when the published text changes. The value is the "Last updated" date of the text.
LEGAL_TERMS_VERSION = env("LEGAL_TERMS_VERSION", default="2026-11-21")
LEGAL_PRIVACY_VERSION = env("LEGAL_PRIVACY_VERSION", default="2026-11-21")

# The oldest app version still allowed to run: one to four numbers with dots. The app compares its
# own version with this at launch, and when it comes back to the front (at most once an hour), and
# shows only an update screen when it is older. Raise it only once the new version is out to
# everyone on the Play Store, or the people it stops have nothing to update to.
MIN_APP_VERSION = env("MIN_APP_VERSION", default="4.0.0")

# The website that share links open: /p/... for a product, /c/<invite token> for a closet. The
# website shows a preview and hands the link to the app when it is installed.
PUBLIC_WEB_BASE_URL = env("PUBLIC_WEB_BASE_URL", default="https://www.shazlo.store").rstrip("/")
