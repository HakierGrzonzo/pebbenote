class Unauthorized(Exception):
    """No valid access token: get a fresh one and connect again"""


class TokenExpired(Unauthorized):
    """The token the client signed in with has expired"""
