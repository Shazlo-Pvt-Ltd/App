"""A pretend Firebase Cloud Messaging for tests: remembers every message, can be told to fail."""

from shazlo.integrations.fcm import FcmRejected, FcmUnavailable, PushMessage, SendResult


class FakeFcm:
    def __init__(self) -> None:
        self.sent: list[tuple[str, PushMessage]] = []
        self.invalid_tokens: set[str] = set()  # FCM says these phones are gone
        self.unreachable_tokens: set[str] = set()  # FCM is down for these
        self.refuse = False  # FCM refuses the message itself

    def send(self, token: str, message: PushMessage) -> SendResult:
        if token in self.unreachable_tokens:
            raise FcmUnavailable("pretend outage")
        if self.refuse:
            raise FcmRejected("pretend refusal")
        if token in self.invalid_tokens:
            return SendResult.INVALID_TOKEN
        self.sent.append((token, message))
        return SendResult.SENT

    def kinds(self) -> list[str]:
        """The kind of every message sent, in order."""
        return [message.data["kind"] for _, message in self.sent]
