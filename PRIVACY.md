# Privacy policy

Pagewing is a Chrome extension that sends your questions, and the parts of web pages you choose, to an AI provider
that you set up. This policy says what it handles, where that goes, and how to delete it.

Last updated: 2026-12-28.

## In short

- Pagewing has no server. Its developer receives none of your data: no messages, pages, keys, usage, or analytics.
- What you ask goes from your browser straight to the AI provider you chose, with your own key or sign-in.
- Everything Pagewing keeps stays in your Chrome profile, until you delete it or remove the extension.
- Update model list (Settings) downloads the public list of models from pi.dev, and sends nothing of yours.
- Local agents (Settings > Advanced, off by default) lets programs on your computer, such as a coding agent, use the
  page tools in their own tab groups.

## What goes to your AI provider

Pagewing works with OpenAI, Anthropic, OpenRouter, and DeepSeek. When you send a message, Pagewing sends the request to
the provider of the model you picked, and to no one else. Depending on what you ask and which tools you allow
(Settings > Tools), a request can contain:

- your messages, and the text you selected;
- the images and text files you attach to a message;
- the title and address of the attached page, and, if the tab has left it when you send, the title and address of the
  page the tab shows, or the site Pagewing last saw the tab sent to;
- the text Pagewing reads from the page, and the list of its links, buttons, fields, and headings;
- screenshots of the tab;
- the console messages and errors of the tabs pi uses, and the method, address (without its query), and status of
  their network requests, never their headers or content (Settings > Tools > Console and network);
- the scripts Pagewing writes, and what they return;
- the titles and addresses of the tabs in the attached tab's Chrome group;
- earlier messages and results in the same chat, so the model has the conversation.

When Pagewing reads or observes a page, it leaves out what is typed in form fields, and it never reads text selected
in a password field. A screenshot shows what the tab shows, and a script you allow can read anything on the page.

The provider handles this under its own privacy policy and terms. With OpenAI's web search turned on (Settings >
Providers > OpenAI), OpenAI may search the web for a request.

## The model list from pi.dev

When you click Update in Settings > Models, Pagewing downloads the list of models for each provider from
pi.dev, the model catalog of the pi project that Pagewing is built on. The request carries no key, message, page,
cookie, or referrer; like any web request, it shows pi.dev your IP address and browser. Pagewing never contacts pi.dev
on its own. With Sign in with ChatGPT, Update also asks OpenAI which models your plan offers, with your sign-in, as
signing in and Verify do.

## Keys and sign-in

- API keys are sent only to the provider they belong to, to verify them and to send requests.
- With Sign in with ChatGPT, the sign-in tokens are sent only to OpenAI. Pagewing also keeps the account's email
  address, to show which account is signed in. Signing out asks OpenAI to end the sign-in.
- Keys and tokens are stored unencrypted in the Chrome profile (`chrome.storage.local`). Web pages and other
  extensions cannot read them; programs running as you, or anyone with your profile's files, can.

## What Pagewing stores on your computer

- **Chats**, in the extension's own database: your messages and what you attached to them, the answers, and what
  Pagewing read or did on pages (page text, screenshots, scripts and their results), until you delete all chats.
- **Settings and prompts**, in `chrome.storage.local`.
- **The model list** downloaded from pi.dev, in `chrome.storage.local`, until the next update.
- **Unsent messages** and which chat each tab shows, in `chrome.storage.session`, until the browser closes or the
  extension reloads.
- **A diagnostics log** of the extension's own events and errors, without keys, shown on its Diagnostics page.
- **Console messages and network requests** of the tabs in use, in memory only: the requests in the extension's
  background worker, until the tab closes or leaves its group, Console and network is turned off, or the worker stops;
  the console messages in the page itself, until the page unloads. While a site is in use, any page of that site that
  loads, also in a tab outside the group, keeps its last 300 console messages the same way: Pagewing reads them only
  if that tab comes into use, and then starts from an empty list. Turning Console and network off, or ending the use,
  stops this for pages that load later; a page already loaded keeps its messages until it unloads.

None of this leaves your computer, except as part of a request to your AI provider described above.

## Scripts on pages

With Run script allowed, Pagewing can run a script that the model writes on a page you are visiting. It runs as you,
with your login on that site, so it could change things there or send page data to other sites. Pagewing shows each
script and asks before running it, unless you choose to let the next ones run for the rest of an answer or chat, or
set Run script to On. Run script also needs Chrome's "Allow User Scripts" switch for Pagewing, which is off by default:
setup asks you to turn it on, and you can skip it.

## Local agents

With Settings > Advanced > Local agents turned on, programs on your computer that connect through `pagewing-mcp`, such
as a pi coding-agent session, can use Pagewing's page tools. Each one works in a Chrome tab group of its own, on any
site, and Pagewing does not ask you before it acts; Off in Settings > Tools still applies. Tabs you open from an
agent's tab, or drag into its group, join it.

What the tools return goes to that program: the text and outline of the pages in its group, screenshots of them,
their console messages and network requests, the results of scripts it runs, and the titles and addresses of its
tabs. Pagewing sends this only over a connection on your computer, and to no one else. On macOS and Linux, only your
user account can open that connection. On Windows, other ordinary accounts cannot send requests on it, but two cases
are not covered: another account on the same PC can take the connection's name before Pagewing's helper starts and
receive your agent's requests (addresses, text to type, scripts), though not reach your Chrome through it; and
Windows does not stop a client on another computer, signed in as you or as an administrator of this PC, from using the
connection where your network allows it. So on Windows, use Local agents only on a PC whose user accounts you trust.
The program may send what it receives on, for example to its own AI provider, under its own policy. Turning on Local agents asks Chrome for native messaging, for network
requests, and for access to all sites; turning it off ends every agent's session.

## Access to pages

Pagewing reads a tab only after you click its toolbar button, use its right-click menu, or press one of its shortcuts
there, or on sites you allowed with "Always allow" or "Allow all sites". Settings > Advanced > Sites lists them and removes them.
On a page it may read, Pagewing notes which site a link, a form, or the page itself sends the tab to next, so that if
it then needs access there, it can ask for that site by name. It keeps only the site's name, in memory, until the tab
moves on to a page Pagewing may read or closes. A message you send about a page the tab has left tells your AI
provider that site, as above.

Files on your computer (`file://`) are read only if you turn on Chrome's "Allow access to file URLs" for Pagewing, and
then only the file you opened pi on: its text, or with Screenshot page on, an image of a text file, a PDF, or an
image. Like a page, what is read goes to your AI provider, with the file's path as its address. pi does not open other
files, act on the file, or run scripts in it.

## Deleting your data

- **All chats:** Settings > Advanced > Data > Delete all chats. Settings, keys, and the sign-in stay.
- **One chat:** Pagewing cannot yet delete a single chat. Remove from History (History, then the chat's ⋯ menu)
  hides it, but its data stays stored until you delete all chats.
- **A key or the ChatGPT sign-in:** Settings > Providers.
- **Local agents:** turn the switch off in Settings > Advanced. What an agent received is kept under that program's
  own terms.
- **Everything:** remove the extension at `chrome://extensions`. Chrome deletes all of its stored data.

What a provider received is kept under that provider's policy; deleting it in Pagewing does not delete it there.

## What Pagewing does not do

Pagewing does not sell your data, use it for advertising, or transfer it for any purpose other than answering your
requests. It does not use your data to decide creditworthiness or for lending. Its use of data follows the Chrome Web
Store User Data Policy, including the Limited Use requirements.

## Changes and contact

Changes to this policy are made in this file, with a new date at the top. Questions:
[open an issue](https://github.com/yzhg1983/pagewing/issues).
