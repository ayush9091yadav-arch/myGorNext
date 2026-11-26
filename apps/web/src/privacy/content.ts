/**
 * The public myGroNext privacy policy (owner 26-11-2026, Ruling 442), shown at
 * https://my.gronext.in/privacy. Every statement comes from the data inventory of 26-11-2026
 * (reports/2026-11-26-mygronext-data-inventory.md): what the code collects, stores, logs and
 * sends. Change the code, change this text. `[[...]]` marks what only the owner can fill in
 * (legal entity details, the Grievance Officer, the e-mail provider); they show highlighted.
 * Inline marks: `**bold**`, `[[placeholder]]`, `[text](href)`.
 */
export type PolicyBlock =
  string | { list: string[] } | { caption: string; head: string[]; rows: string[][] };

export interface PolicySection {
  id: string;
  title: string;
  blocks: PolicyBlock[];
}

const COMPANY = 'GroNext Future Private Limited';
const GRIEVANCE_EMAIL = '[[Grievance Officer e-mail]]';

export const POLICY = {
  pageTitle: 'Privacy Policy | myGroNext',
  title: 'myGroNext Privacy Policy',
  effective: '26 November 2026',
  company: COMPANY,
  intro: [
    `myGroNext is the ordering and account app that ${COMPANY} ("GroNext", "we", "us") runs for the businesses that buy from GroNext (our "partners"). You can use it on the web at **my.gronext.in** and as the **myGroNext** app for Android and iPhone.`,
    'This policy explains, in plain words, what personal data myGroNext collects, why, who it goes to, how long we keep it, and how you can use your rights under Indian law, including the Digital Personal Data Protection Act, 2023 and its Rules, and the Information Technology Act, 2000.',
  ] as PolicyBlock[],
  sections: [
    {
      id: 'who-we-are',
      title: 'Who we are',
      blocks: [
        `myGroNext is run by **${COMPANY}**, the "Data Fiduciary" for your personal data under the Digital Personal Data Protection Act, 2023.`,
        {
          list: [
            'Registered office: [[registered office address]]',
            'CIN: [[CIN]]',
            `Privacy contact: our Grievance Officer (section 14), ${GRIEVANCE_EMAIL}`,
          ],
        },
        'myGroNext is a business app. Logins are created only by GroNext, at the request of a partner firm, for the owner and staff of that firm. Nobody can sign themselves up.',
      ],
    },
    {
      id: 'what-we-collect',
      title: 'What we collect',
      blocks: [
        '**From GroNext’s records, when your firm is set up.** GroNext’s team enters your login in our sales system; two people must approve it. We receive:',
        {
          list: [
            'your name, mobile number, e-mail address (if your firm gave one) and your role in the firm (for example Owner, Accounts, Purchaser or Viewer)',
            'your firm’s name, customer code, GST number, billing and delivery addresses',
            'your firm’s account with GroNext from our accounting system (SAP): invoices, credit notes, goods returns, payments and cheques received, outstanding and due dates, deliveries (including the transporter, LR, e-way bill and vehicle number) and letters GroNext sends you. The PDF copies of your invoices and credit notes come from GroNext’s document store and are copied to our server.',
          ],
        },
        '**When you sign in.**',
        {
          list: [
            'the mobile number you type and the one-time login code we send you. We store only a scrambled form (a keyed hash) of the code, never the code itself.',
            'your IP address and its network block, to limit repeated code requests',
            'a robot check result from Cloudflare Turnstile',
            'your device type and browser, worked out from your browser’s or the app’s standard “user agent” text (for example “Chrome on Windows”), the app’s version number, and the approximate country (and, if enabled, city) that our network provider Cloudflare reports for your connection',
            'a random sign-in key for your session and, if you choose to trust a device, a random device key. We keep only a scrambled form of each.',
            'which version of the consent notice you agreed to, and when',
          ],
        },
        '**When you use myGroNext.**',
        {
          list: [
            'orders you place: products, quantities, delivery address or pickup, your own reference and remarks, and, for a pickup, the name, mobile number or vehicle number of the person who collects it (if you give them)',
            'order change or cancel requests',
            'your cart, your wish list, products you viewed recently (to show them again on Home) and your recent searches (you can clear them)',
            'your message settings (which updates you want, on WhatsApp or e-mail) and, if you reply STOP on WhatsApp, that choice',
            'problems and requests you report, with up to 4 photos you choose to attach (website only)',
            'which products’ prices your firm looked at each day (firm, product and day, not who), for security checks',
            'usage records: see section 12',
            'in the app, when a screenshot is taken of a protected screen: the screen’s name and the phone type (Android or iPhone), to protect your firm’s figures',
            'technical records: the date, time and address of each request and error reports in our server logs. Our application logs do not record your IP address; mobile numbers and e-mail addresses in them are masked.',
          ],
        },
        '**What we do not collect.** Your location from your phone’s GPS; your contacts; photos or files on your phone (only the photos you choose to attach are sent); your messages; information from other apps; Aadhaar or PAN copies; card, bank or UPI details (myGroNext does not take payments). The app asks for no camera, microphone, location, contacts, photo library or Face ID / fingerprint permission, and has no advertising or third-party analytics code.',
      ],
    },
    {
      id: 'why',
      title: 'Why we use it',
      blocks: [
        {
          caption: 'What we use your data for',
          head: ['Purpose', 'Data used'],
          rows: [
            [
              'Sign you in safely',
              'Mobile number, login code (scrambled), IP address, robot check, device type, session and device keys',
            ],
            [
              'Protect your account and your firm',
              'Device list, approximate city and country, login times, login alerts to you and your firm’s Owner, screenshot records, price-view records, audit log',
            ],
            [
              'Show your firm’s account',
              'Firm, role, invoices, credit notes, returns, payments, outstanding, deliveries, letters',
            ],
            [
              'Take and track your orders',
              'Order details, delivery or pickup details, references and remarks, sent to GroNext for approval, billing and delivery',
            ],
            [
              'Answer your problems and requests',
              'What you report, the photos you attach, your name and role',
            ],
            [
              'Send service messages',
              'Mobile number, e-mail, name: login codes, login alerts, account-change notices and, if you choose, order and account updates',
            ],
            [
              'Improve our service',
              'Usage records (section 12): what is searched for and not found, which products and offers are looked at, where ordering is slow',
            ],
            [
              'Follow the law',
              'Tax and accounting records; answers to lawful requests from authorities',
            ],
          ],
        },
        'We do not sell your data, use it for advertising, or share it with other companies for their own marketing. Your firm’s data is never shown to another partner.',
      ],
    },
    {
      id: 'legal-basis',
      title: 'Your consent and the legal basis',
      blocks: [
        '**Consent.** The first time you sign in, and again whenever this notice changes in a way that matters, myGroNext shows you a short notice and asks you to tap **I agree**. We record the version and the time. You cannot continue without agreeing; you can still buy from GroNext through your salesperson.',
        '**Legitimate uses.** Some data is used because you or your firm gave it to us for a clear purpose, or because a law requires it (section 7 of the DPDP Act): for example the mobile number you type to get a login code, your firm’s purchase, payment and delivery records, and records that tax and accounting law makes us keep.',
        '**Usage records are part of how myGroNext works** (section 12). There is no setting to turn them off.',
        '**Withdrawing consent.** You can withdraw your consent at any time by asking us to close your login (section 9). After that we stop using your personal data for myGroNext, except what the law makes us keep. Withdrawing does not affect anything done before.',
      ],
    },
    {
      id: 'sharing',
      title: 'Who we share it with',
      blocks: [
        '**Inside GroNext**, only the staff who serve your account (your salesperson, back office, credit and accounts) and the small technical team that runs myGroNext, each seeing only what their work needs. Orders, requests and problem reports go to GroNext’s own sales system (Sales Connect) and accounting system (SAP).',
        '**Inside your firm**, other people with a myGroNext login see your firm’s orders, documents and outstanding, as their role allows. Your firm’s Owner is told when you sign in on a new device and when your access changes.',
        '**Service providers** who work for us under contract, only for that purpose:',
        {
          caption: 'Our service providers',
          head: ['Provider', 'What they do', 'What they receive', 'Where'],
          rows: [
            [
              'Meta Platforms (WhatsApp Business Platform)',
              'Delivers login codes, login alerts and account messages on WhatsApp',
              'Your mobile number and the message',
              'Meta’s servers, which may be outside India',
            ],
            [
              'Cloudflare',
              'Connects my.gronext.in and the app to our server securely, and runs the Turnstile robot check',
              'Your IP address, device and browser details and the encrypted traffic between you and myGroNext; for the robot check, your IP address',
              'Cloudflare’s global network, which may be outside India',
            ],
            [
              'Amazon Web Services (S3)',
              'Holds GroNext’s PDF copies of invoices and credit notes, which myGroNext copies to its own server to show you',
              'The PDFs (your firm’s name, GST number, address and the document)',
              'India (Mumbai region)',
            ],
            [
              'E-mail provider: [[name of the e-mail provider]]',
              'Sends e-mail copies of alerts and notices, if your e-mail is on record',
              'Your e-mail address and the message',
              '[[country or region]]',
            ],
            [
              'Expo (EAS Update)',
              'Delivers updates to the myGroNext app',
              'Your phone’s IP address and the app version when the app checks for an update',
              'Expo’s servers, which may be outside India',
            ],
          ],
        },
        'Apple (App Store) and Google (Google Play) handle the download of the app under their own privacy policies.',
        '**Authorities**, when a law, court or government authority requires it.',
        'Indian law allows personal data to be processed outside India, except in countries the Government restricts. We follow any such restriction.',
      ],
    },
    {
      id: 'storage-security',
      title: 'Where it is stored and how we protect it',
      blocks: [
        'myGroNext’s database and servers run on **GroNext’s own equipment, on our premises in India**. GroNext’s document store for invoice and credit-note PDFs is in Amazon Web Services in Mumbai. Encrypted backups are made every night.',
        {
          list: [
            'All connections to myGroNext are encrypted (HTTPS).',
            'Our server has no open port to the internet; traffic reaches it only through Cloudflare’s secure tunnel.',
            'Login codes, session keys and device keys are stored only in scrambled (hashed) form.',
            'Sign-in is allowed only from India.',
            'Your firm’s data is separated from every other firm’s inside the database.',
            'Mobile numbers and e-mail addresses are masked in our server logs.',
            'On your phone, saved account data is encrypted, and is deleted when you sign out, when your access ends or when you switch firm.',
            'Access by GroNext staff is limited to what their work needs, and important actions are recorded in an audit log.',
          ],
        },
        'Please keep your phone locked, never share a login code, and tell us at once if your phone is lost so we can remove it from your account. You can also remove a device yourself under **You → Devices**.',
        'If a personal data breach happens, we will tell you and the Data Protection Board of India as the law requires.',
      ],
    },
    {
      id: 'retention',
      title: 'How long we keep it',
      blocks: [
        {
          caption: 'How long we keep each kind of data',
          head: ['Data', 'How long'],
          rows: [
            ['Login codes and code-request records (with IP address)', '24 hours'],
            [
              'Signed-in sessions',
              'Phone: ends after 7 days unused, at most 30 days. Computer: ends after 2 hours unused, at most 12 hours.',
            ],
            ['Trusted devices', '90 days after the device was last used'],
            ['Messages we sent you (WhatsApp and e-mail queue)', '30 days after sending'],
            ['Notifications in the app', '90 days'],
            ['Price-view records', '31 days'],
            [
              'Recently viewed products and recent searches',
              'Only the latest few are kept; you can clear your searches at any time',
            ],
            ['Usage records (section 12)', '24 months, then deleted automatically'],
            [
              'Orders you placed in myGroNext, with their remarks and pickup details',
              '3 years after the order was sent',
            ],
            [
              'Problems and requests you report',
              '2 years after they are resolved. Photos you attach are deleted from myGroNext once passed to GroNext’s sales system.',
            ],
            ['Server logs', 'Rotated by size, usually kept a few weeks or less'],
            ['Encrypted backups', '30 days on our server; [[off-site backup period]]'],
            [
              'Your name, mobile, e-mail and role',
              'While you have a login, then [[period after access ends]]',
            ],
            [
              'Your firm’s account pages (invoices, credit notes, payments, outstanding)',
              'While your firm uses myGroNext; removed from myGroNext when the firm is closed. GroNext keeps its own accounting records in SAP as long as tax and accounting law requires.',
            ],
            ['Audit log of important actions', '[[audit log period]]'],
            ['Data saved on your phone', 'Until you sign out, your access ends or you switch firm'],
          ],
        },
      ],
    },
    {
      id: 'your-rights',
      title: 'Your rights',
      blocks: [
        'Under the Digital Personal Data Protection Act, 2023, you can:',
        {
          list: [
            '**ask for a summary** of the personal data we hold about you, how we use it, and who we shared it with',
            '**ask us to correct, complete or update it**, for example a changed mobile number, name or e-mail',
            '**ask us to erase it** when it is no longer needed for the purpose it was given for, except what the law makes us keep (such as invoices)',
            '**withdraw your consent** by asking us to close your login',
            '**nominate another person** to use these rights for you if you die or become unable to',
            '**raise a grievance** with our Grievance Officer (section 14) and, if you are not satisfied with the answer, complain to the Data Protection Board of India',
          ],
        },
        '**How to ask.** Sign in and open **You → Report a problem**, choose **Privacy request** and write what you need; or write to our Grievance Officer at ' +
          GRIEVANCE_EMAIL +
          ' from your registered e-mail, giving your name, firm and registered mobile number so we can check it is you. We acknowledge a privacy request within 1 working day and answer within 30 days.',
      ],
    },
    {
      id: 'deletion',
      title: 'Deleting your account and data',
      blocks: [
        'You can ask us to close your myGroNext login and delete your personal data at any time, without needing your firm’s approval:',
        {
          list: [
            '**In the app or on the web:** You → Report a problem → **Privacy request**, and write “Please close my login and delete my data”.',
            `**By e-mail:** write to ${GRIEVANCE_EMAIL} from your registered e-mail, or ask your GroNext salesperson.`,
          ],
        },
        'Your firm’s Owner can also ask GroNext to remove any person’s login at any time.',
        'When we close your login we sign you out on every device and remove your trusted devices. We then delete or anonymise your personal data, except records the law makes us keep (such as invoices, credit notes, payments and the orders behind them), which we keep only for that legal period. Usage records are deleted after 24 months at the latest.',
      ],
    },
    {
      id: 'children',
      title: 'Children',
      blocks: [
        'myGroNext is a business app for the owners and staff of firms that buy from GroNext. It is meant only for people aged 18 or over. We do not knowingly create a login for anyone under 18; if we learn of one, we close it and delete the data.',
      ],
    },
    {
      id: 'cookies',
      title: 'Cookies and storage on your device',
      blocks: [
        'The website uses only the cookies it needs to work. There are no advertising or tracking cookies.',
        {
          caption: 'Cookies and storage the website uses',
          head: ['Name', 'What it is for', 'How long'],
          rows: [
            [
              '__Host-sid',
              'Keeps you signed in (a random session key)',
              'Until the session ends (section 8)',
            ],
            ['__Host-login', 'Carries you through the sign-in steps', '10 minutes'],
            ['__Host-tdid', 'Remembers a device you chose to trust', '90 days'],
            [
              'mygronext.listView (browser local storage)',
              'Remembers whether you like products as a grid or a list',
              'Until you clear it',
            ],
          ],
        },
        'The cookies are secure, cannot be read by page scripts, and are never sent to other websites. Cloudflare’s Turnstile check runs on the sign-in page and may use its own data to tell people from robots.',
        'The app keeps your session and device keys in your phone’s secure storage (Keychain on iPhone, Keystore on Android), excluded from cloud backup, and keeps an encrypted copy of recent account pages so they open quickly. Both are deleted when you sign out.',
      ],
    },
    {
      id: 'analytics',
      title: 'Analytics: what we record about use',
      blocks: [
        'myGroNext keeps its own usage records, on GroNext’s servers only. **We use no third-party analytics, advertising or crash-reporting service**, and no outside company receives these records.',
        '**What is recorded**, with your login, your firm, the device record and the time:',
        {
          list: [
            'signing in, and opening the app or website on a saved session',
            'what you search for (the words, and how many results were found)',
            'which products, product types, brands, customer offers, banners, announcements, orders, documents, letters and outstanding you open',
            'adding to or removing from your cart and wish list, and orders you place',
            'documents you download, notifications you open, problems you report, and clearing your search history',
          ],
        },
        '**What is never recorded in a usage record:** prices, stock, amounts, your location, your contacts, your IP address, a device fingerprint, or anything you type other than search words. Scrolling, swiping and similar small actions are not recorded.',
        '**Why:** to see which products and offers partners look for, what is missing from our range, and where ordering is slow, so we can stock and serve you better. Recording use is part of how myGroNext works and cannot be switched off. Usage records are deleted after 24 months.',
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        'We will update this policy when myGroNext or the law changes, and show the new effective date at the top. If a change matters, myGroNext will show you the new notice and ask you to agree again the next time you sign in.',
      ],
    },
    {
      id: 'contact',
      title: 'Grievance Officer and contact',
      blocks: [
        'For any question, request or complaint about your personal data, contact our Grievance Officer:',
        {
          list: [
            'Name: [[Grievance Officer name]]',
            `E-mail: ${GRIEVANCE_EMAIL}`,
            'Phone: [[phone number, working days and hours]]',
            `Post: Grievance Officer, ${COMPANY}, [[registered office address]]`,
          ],
        },
        'We acknowledge a privacy request within 1 working day and answer within 30 days. If you are not satisfied, you can complain to the Data Protection Board of India.',
        'For questions about orders, prices or your account, call your GroNext salesperson, or use **Help** in myGroNext.',
      ],
    },
  ] as PolicySection[],
};
