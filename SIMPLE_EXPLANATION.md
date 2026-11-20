# Gitmas explained simply

## What we are making

Gitmas helps a company watch its computers, applications, and network from one screen while keeping private details inside the company.

The company can see which systems are healthy, what is going wrong, and what it should check first.

## How it works

1. A small program runs inside the company and watches its systems.
2. It keeps detailed records and private information there.
3. It creates a short, approved report, such as how busy a computer is, whether a service responds, or how many failed sign-in attempts happened.
4. It replaces identifying details with private reference names.
5. It sends the approved report securely to the central service.
6. The central service brings reports together and shows them on the team's screen.
7. Each company sees its own information.

For example, a detailed failed sign-in record may contain a person's name and other private details. Gitmas keeps that record inside the company. The shared screen receives an approved count of failed attempts during a short period.

## How it spots a problem

Gitmas learns what is usual for each system.

If a network connection usually responds quickly and suddenly becomes much slower, it highlights the change. If two applications using that connection also slow down, it brings those related warnings together.

The screen explains what changed, which systems are affected, and what to investigate first. The team can inspect the evidence behind the suggestion.

## What happens when the connection breaks

The local program saves approved reports while it cannot reach the central service.

It sends them when the connection returns. Each report has its own reference number, so sending it again does not create a second copy on the shared screen.

The screen also shows when a local program has stopped checking in. It makes old information visibly stale.

## How we prove private information stayed local

We show the detailed record on the company's local screen.

Next to it, we show the exact approved report prepared for sending. We match that report with the copy received centrally.

During the demonstration, we can put a clearly fake password in a local record and follow the resulting report through the system.

## What the health labels mean

- Excellent means systems are reporting and behaving as expected.
- Good means things are generally normal, with a small change or a normal range still being learned.
- Fair means something needs attention.
- Poor means a serious problem exists or a local program has stopped checking in.

The screen shows the reason for each change.

## How we will build it

First, we will send one safe measurement from a company's local program to the shared screen. We will make sure only an approved sender can submit it.

Next, we will disconnect the program and prove that saved reports arrive correctly after reconnecting.

Then, we will teach the system to recognize unusual behavior and combine related warnings.

After that, we will finish the team sign-in, company separation, and screens for investigating problems.

Finally, we will ask someone to trigger problems during the demonstration and show the results live.

## How we know it works

We will check that reports appear quickly, warnings appear promptly, and a missing local program is noticed within a minute.

We will also check that private details stay local, companies cannot see each other's information, and reconnecting leaves no missing or repeated reports within the tested conditions.

## What we will show the judges

A fake private detail appears in a local record. The central screen receives only an approved summary.

A network problem slows down two applications. Gitmas shows one related problem and explains its suggestion.

The connection breaks and returns. Saved reports arrive, and we show the counts that prove recovery worked.

These are planned capabilities. Implementation and live tests will establish which ones are complete.