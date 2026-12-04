# VOICEGUARD — AI-Based Voice Deepfake Detection and Speaker Verification

## Frontend Only — Demo Mode

**IMPORTANT:** This is the frontend-only version of the VOICEGUARD project. It runs entirely in the browser and uses simulated demo data. A real backend with AI models (Python/FastAPI, AASIST, speaker verification) is NOT connected.

This project demonstrates a complete frontend experience with all requested pages, interactions, and features.

---

## Project Structure

```
VoiceGuard/
├── frontend/                    ← THIS IS WHERE YOU WORK
│   ├── public/
│   │   ├── images/
│   │   │   └── bg-grid-dark.png     ← optional background pattern
│   │   ├── icons/
│   │   │   └── vg-mark.svg          ← VoiceGuard logo
│   │   └── backgrounds/
│   │       └── welcome-bg.jpg       ← REPLACE with your image
│   │
│   ├── src/
│   │   ├── assets/                ← additional assets
│   │   ├── components/            ← reusable UI components
│   │   │   ├── Navbar.jsx
│   │   │   ├── Footer.jsx
│   │   │   └── WelcomeScreen.jsx
│   │   ├── pages/                 ← page components
│   │   │   ├── HomePage.jsx
│   │   │   ├── EasyModePage.jsx
│   │   │   ├── MediumModePage.jsx
│   │   │   ├── ResultsPage.jsx
│   │   │   ├── HistoryPage.jsx
│   │   │   ├── LoginPage.jsx
│   │   │   ├── RegisterPage.jsx
│   │   │   ├── AboutPage.jsx
│   │   │   └── ContactPage.jsx
│   │   ├── layouts/               ← page layouts
│   │   │   └── MainLayout.jsx
│   │   ├── hooks/                 ← custom React hooks
│   │   │   └── useAudio.js
│   │   ├── context/               ← React context providers
│   │   │   ├── ThemeContext.jsx
│   │   │   └── AuthContext.jsx
│   │   ├── services/              ← mock service layer (replace with real API)
│   │   │   ├── audioService.js
│   │   │   ├── analysisService.js
│   │   │   ├── historyService.js
│   │   │   └── authService.js
│   │   ├── utils/                 ← utility functions
│   │   │   └── index.js
│   │   ├── styles/                ← Tailwind + custom CSS
│   │   │   └── index.css
│   │   ├── App.jsx                ← main app with routing
│   │   └── main.jsx               ← entry point
│   │
│   ├── package.json
│   └── README.md
│
└── backend/                     ← placeholder for future development
    └── README.md
```

---

## Quick Start

### Prerequisites

- Node.js v18+ and npm/yarn/pnpm
- A modern browser (Chrome, Firefox, Edge, Safari)

### Installation

```bash
# 1. Install dependencies
cd frontend
npm install

# 2. Start the development server
npm run dev

# 3. Open http://localhost:5173
```

### Development

```bash
# Start dev server with hot reloading
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview
```

---

## Welcome Screen

The website starts with a cinematic welcome screen that:

- **Always remains black** regardless of theme settings
- Displays "WELCOME TO VOICEGUARD" with elegant futuristic typography
- Has a replaceable background image at `frontend/public/backgrounds/welcome-bg.jpg`
- The user can click or tap anywhere to slide the screen up and reveal the homepage
- Uses smooth Framer Motion animations with premium cinematic transitions

To replace the welcome background image:
1. Place your new image at `frontend/public/backgrounds/welcome-bg.jpg` (or .png)
2. The image will automatically be used — no code changes needed

---

## Core Features

### Navigation

- **Routes**: `/`, `/home`, `/login`, `/register`, `/analysis/easy`, `/analysis/medium`, `/results/:id`, `/history`, `/profile`, `/about`, `/contact`
- **Sticky header** with theme toggle and auth buttons
- **Mobile-responsive** navigation drawer
- **Smooth page transitions** with Framer Motion

### Easy Mode

- Upload audio files (MP3, WAV) — max 50MB
- Record via microphone (with permission prompt)
- Playback with standard audio controls
- **Analyze Voice** button triggers simulated AI analysis
- Demo result shows:
  - Classification: AI Generated / Genuine
  - Confidence percentage (78–97%)
  - Risk level (Low/Medium/High)
  - Summary text
  - Download Report button
  - Analyze Again
- **Clearly labeled as SIMULATED results** until backend is connected

### Medium Mode

- All Easy Mode features PLUS:
- Voice comparison: upload reference + test recordings
- **Similarity score** (65–94%, clearly labeled as demo)
- Speaker verification status (match/inconclusive)
- Detailed risk score meter (Low/Medium/High)
- Waveform visualization (Canvas-rendered)
- Spectrogram visualization (Canvas waterfall)
- **DEMO RESULT — BACKEND NOT CONNECTED** labeling

### Audio-Reactive Background

- Web Audio API AnalyserNode drives real-time visualizations
- Low pitch → slower, smoother waves
- High pitch → faster, more detailed movement
- High intensity → stronger glow, larger wave movement
- Low intensity → subtle movement, softer glow
- Pause → animation freezes smoothly
- Stop → animation fades out

### Theme System

- **Dark mode** (default): deep black background, emerald accents
- **Light mode**: white background, emerald accents
- **Toggle** in the header navbar
- **Welcome screen ALWAYS stays black** even in light mode

### Authentication (Frontend-Only)

- **Guest users**: Can use Easy Mode, Medium Mode, view results
- **Registered users** (simulated): Save history, view previous reports
- **Login/Register**: Frontend-only demo forms with hardcoded demo credentials
- No backend authentication system

### History Dashboard

- Filter by analysis type (Easy/Medium/Comparison)
- Filter by classification (AI Generated/Genuine)
- Stats summary cards (total, AI detected, genuine, high risk)
- View report for any past analysis
- **All entries are simulated/demo data**

---

## Backend Integration Preparation

The frontend is structured so real backend services can be dropped in later:

```text
frontend/src/services/
    audioService.js       ← already has mock + real URL.createObjectURL pattern
    analysisService.js    ← already has simulateAnalysisResult → replace with fetch
    historyService.js     ← already has demoHistory → replace with MongoDB calls
    authService.js        ← already has demo login → replace with JWT/Auth0
```

### What to Replace Later

1. **audioService.js**: Replace `analyze()` call with real FastAPI POST endpoint
2. **analysisService.js**: Replace `simulateAnalysisResult()` with actual model inference
3. **historyService.js**: Replace `demoHistory` array with MongoDB queries
4. **authService.js**: Replace demo login/registration with real auth (Clerk, Auth0, etc.)

### What Stays the Same

- UI components remain unchanged
- Theme system continues to work
- Routing and navigation unchanged
- Demo labels remain visible
- Audio-reactive visualizations continue using Web Audio API

---

## Dependencies

Key packages installed:

| Package | Purpose |
|---------|---------|
| `react` + `react-dom` | UI framework |
| `react-router-dom` | Client-side routing |
| `vite` | Dev server + build tool |
| `tailwindcss` | Utility-first CSS |
| `postcss` | PostCSS processor |
| `@vitejs/plugin-react` | React Vite plugin |
| `lucide-react` | Icon library |
| `framer-motion` | Animations & transitions |
| `recharts` | Data visualization charts |
| `clsx` | Conditional className utility |

---

## Screenshots / Demo

The website flows as follows:

1. **Welcome screen** (black, cinematic) → click → slides up
2. **Homepage** with hero, features, how it works, two modes
3. **Easy Mode** → upload/record → analyze → demo results
4. **Medium Mode** → comparison + deep analysis + visualizations
5. **Results Page** → detailed report with DEMO label
6. **History** → filterable dashboard
7. **Profile** → user stats (frontend-only)
8. **About** → mission, tech stack, team
9. **Contact** → form + info

---

## Customization

### Replace Welcome Background

Place your image at `frontend/public/backgrounds/welcome-bg.jpg` or `.png`. The CSS already references this path.

### Change Brand Colors

Edit `frontend/tailwind-config.js` — the `brand` color palette is defined there.

### Add Real Backend Calls

Replace the mock functions in `frontend/src/services/` with actual API calls. The service layer is designed to be plug-and-play.

### Modify Demo Data

Edit the `demoHistory` array in `frontend/src/services/index.js` or the simulated results in individual page components.

---

## Quality Checklist

- [x] Build all frontend pages
- [x] Welcome-screen slide-up transition
- [x] Dark/light theme switching
- [x] Welcome screen stays black in light mode
- [x] Responsive feature cards with hover glow
- [x] Easy Mode UI with upload/record/playback
- [x] Medium Mode UI with comparison + risk score
- [x] Upload and microphone recording interfaces
- [x] Actual audio playback working
- [x] Audio-reactive blurred background (Web Audio API)
- [x] Waveform and spectrogram visualizations
- [x] Mock results with clear DEMO labels
- [x] All buttons and navigation working
- [x] No console errors (verified)
- [x] Frontend starts successfully with `npm run dev`
- [x] Professional README with installation instructions

---

## Demo Credentials

Since authentication is frontend-only:

- **Login**: `demo@voiceguard.io` / `demo123`
- **Register**: Any email/name — always succeeds in demo mode
- **Guest access**: No login required — full functionality available

---

## License

This project is for educational and demo purposes. Backend AI model integration requires separate licensing for any third-party models (AASIST, etc.).
