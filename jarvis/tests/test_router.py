import pytest

from jarvis.router import route


def r(text):
    steps = route(text)
    return None if steps is None else [repr(s) for s in steps]


CASES = [
    # going places
    ("Go to Claude.", ["open_site(site='claude')"]),
    ("open chatgpt", ["open_site(site='chatgpt')"]),
    ("Switch to Gemini", ["open_site(site='gemini')"]),
    ("Go to cloud", ["open_site(site='claude')"]),  # Whisper's favourite mistake
    ("Open Chat GPT.", ["open_site(site='chatgpt')"]),
    ("Hey Jarvis, take me to my Claude", ["open_site(site='claude')"]),
    ("Gemini", ["open_site(site='gemini')"]),
    ("Open the Claude app", ["open_app(name='Claude')"]),
    ("open chatgpt desktop app", ["open_app(name='ChatGPT')"]),
    # new chats
    ("New chat", ["new_chat()"]),
    ("Open a new chat.", ["new_chat()"]),
    ("Start a new conversation in Gemini", ["new_chat(site='gemini')"]),
    ("new chatgpt chat", ["new_chat(site='chatgpt')"]),
    # chains
    (
        "Go to Claude and open new chat",
        ["open_site(site='claude')", "new_chat(site='claude')"],
    ),
    (
        "Go to Claude, new chat, type hello world and send.",
        [
            "open_site(site='claude')",
            "new_chat(site='claude')",
            "type_text(text='hello world', site='claude')",
            "send(site='claude')",
        ],
    ),
    (
        "go to gemini then start a new chat and then type What is the capital of France? and hit enter",
        [
            "open_site(site='gemini')",
            "new_chat(site='gemini')",
            "type_text(text='What is the capital of France?', site='gemini')",
            "send(site='gemini')",
        ],
    ),
    # dictation keeps its case and swallows "and"
    ("Type I love you and I miss you", ["type_text(text='I love you and I miss you')"]),
    ("type Meet me at 5 and open the door, please", ["type_text(text='Meet me at 5 and open the door, please')"]),
    ("Type see you now", ["type_text(text='see you now')"]),
    # send
    ("Send it.", ["send()"]),
    ("hit enter", ["send()"]),
    # ask
    (
        "Ask Claude to write a haiku about the ocean",
        ["ask(site='claude', prompt='write a haiku about the ocean')"],
    ),
    (
        "ask chatgpt what is the tallest mountain?",
        ["ask(site='chatgpt', prompt='what is the tallest mountain?')"],
    ),
    # open a chat by name
    (
        "Open my chat about the pitch deck",
        ["open_chat(query='the pitch deck')"],
    ),
    (
        "Go to the conversation called fundraising plan in ChatGPT",
        ["open_chat(query='fundraising plan', site='chatgpt')"],
    ),
    ("go to my investor email chat", ["open_chat(query='investor email')"]),
    (
        "go to claude and open the chat about brain aging",
        ["open_site(site='claude')", "open_chat(query='brain aging', site='claude')"],
    ),
    # keys, tabs, scrolling
    ("Press command shift T", ["press_keys(keys='cmd+shift+t')"]),
    ("press escape", ["press_keys(keys='escape')"]),
    ("hit page down", ["press_keys(keys='pagedown')"]),
    ("new tab", ["press_keys(keys='cmd+t')"]),
    ("close this tab", ["press_keys(keys='cmd+w')"]),
    ("go back", ["press_keys(keys='cmd+[')"]),
    ("scroll down", ["scroll(direction='down', amount=8)"]),
    ("Scroll up a little", ["scroll(direction='up', amount=3)"]),
    # apps and web
    ("Open Notes", ["open_app(name='Notes')"]),
    ("launch spotify", ["open_app(name='Spotify')"]),
    ("open system settings", ["open_app(name='System Settings')"]),
    ("open youtube.com", ["open_url(url='youtube.com')"]),
    ("go to github dot com", ["open_url(url='github.com')"]),
    ("search for best longevity labs on google", ["open_url(url='https://www.google.com/search?q=best+longevity+labs')"]),
    ("look up neuralink on youtube", ["open_url(url='https://www.youtube.com/results?search_query=neuralink')"]),
    ("search google for brain aging", ["open_url(url='https://www.google.com/search?q=brain+aging')"]),
    ("search youtube for lofi beats", ["open_url(url='https://www.youtube.com/results?search_query=lofi+beats')"]),
    ("google longevity clinics", ["open_url(url='https://www.google.com/search?q=longevity+clinics')"]),
    ("stop", ["stop()"]),
]

BRAIN = [
    "Summarize all my Claude chats",
    "Go across all my chats and get me a summary",
    "What did I talk about with ChatGPT yesterday?",
    "Ask Claude what the capital of Peru is and tell me the answer",
    "open the last chat",
    "open the link",
    "compare what Claude and Gemini said",
    "go to claude and summarize this chat",  # one clause unknown -> whole thing to the brain
    "",
]


@pytest.mark.parametrize("text,expected", CASES)
def test_fast_path(text, expected):
    assert r(text) == expected


@pytest.mark.parametrize("text", BRAIN)
def test_goes_to_brain(text):
    assert r(text) is None
