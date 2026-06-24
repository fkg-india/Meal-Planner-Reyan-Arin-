# Fuel•Up 🥗
**Personalized nutrition, macros, and meal planning for real-world training.**

Fuel•Up is a full-stack **Next.js** application designed to bridge the gap between abstract nutrition numbers and the kitchen. It helps users compute targets, track progress, and generate cooking-friendly meal plans.

> ⚠️ **Note:** This project was built as an **Ashoka University Capstone**. It utilizes **browser storage (localStorage)** for authentication and data persistence to demonstrate architectural concepts without a hosted database. It is not intended as a production-ready multi-tenant SaaS.

---

## 🚀 Key Features

* **Smart Target Calculation:** Computes BMR, TDEE, and goal-specific calorie/macro targets based on user profile.
* **AI Body Logger:** Track weight, sleep, and notes using natural language (e.g., *"76.5kg, 6h sleep, high sodium dinner"*), parsed automatically by AI.
* **Dynamic Meal Planning:** Generates a 3-day meal plan tailored to specific macro distributions and schedules.
* **Cooking-First UI:** A dedicated "Cooking View" optimized for kitchen use with clear recipe steps and quantities.
* **Fuel•Up Coach:** An AI chatbot context-aware of the user's specific profile, macros, and routine.
* **Admin Dashboard:** A capstone-specific demo view to manage local users and data.

---

## 🛠️ Tech Stack

### Core Framework
* **Framework:** [Next.js 15 (App Router)](https://nextjs.org/)
* **Language:** TypeScript
* **Styling:** Tailwind CSS v4 (via `@tailwindcss/postcss`), shadcn/ui, Radix UI primitives
* **Icons:** lucide-react

### Data & State
* **Persistence:** Local browser storage wrappers (`src/lib/store.ts`)
* **Auth:** Lightweight frontend-only auth & roles (SHA-256 hashing)
* **APIs:**
    * **OpenAI API:** Ingredient normalization, Body-log parsing, Fuel•Up Coach
    * **USDA FoodData Central API:** Nutrition data lookup and mapping

### Build Tooling
* PostCSS + Tailwind
* ESLint

---

## 🏗️ Project Structure

```text
meal-planner/
├── public/
│   ├── data/              # Pre-built JSON datasets for foods & recipes
│   └── bodyfat/           # Reference images for onboarding
├── data/                  # Raw & intermediate data (CSV, JSONL)
├── scripts/               # Node scripts for ingesting & normalizing food data
├── src/
│   ├── app/
│   │   ├── api/           # Server routes (OpenAI/USDA integrations)
│   │   └── (routes)/      # /dashboard, /plan, /cook, /coach, /admin
│   ├── components/
│   │   ├── app-shell.tsx  # Global shell with floating nav
│   │   └── ui/            # shadcn/ui components
│   └── lib/
│       ├── auth.ts        # Local auth + roles
│       ├── store.ts       # LocalStorage wrapper
│       ├── nutrition/     # Calc logic, USDA, normalization
│       ├── weight.ts      # Body log utilities
│       └── distribution.ts # Meal distribution helpers

## ⚙️ Getting Started

### 1. Environment Setup
Create a `.env.local` file in the root directory. You will need API keys for OpenAI and USDA to fully enable the AI and nutrition features.

```bash
# .env.local

# Required for Ingredient normalization, Body-log parser, and AI Coach
OPENAI_API_KEY=sk-...

# Required for USDA food lookups
USDA_API_KEY=...

### 2. Installation
Install the Dependencies 
```bash
npm install

### 3. Run Development Server
Start the local server:
```bash
npm run dev

Open http://localhost:3000 in your browser. You should see the home page with the floating menu button in the top-left corner.

## 📖 Usage Guide

### 1. Basic Flow & Onboarding
* **Sign Up / Log In:** Use the floating menu (top-left) to navigate to the Login/Sign-up page.
* **Complete Onboarding:** Fill out your profile details (goal, activity level, meals per day, etc.).
    * *Note: This data is stored locally in your browser.*

### 2. Dashboard
* **View Targets:** See your daily calorie targets and macro breakdown based on your profile.
* **Personal Calibration:** Use the slider (±10%) to adjust your daily intake if necessary.
* **AI Body Logger:** Log your data using natural language in the text area.
    * *Example:* `2025-12-05 76.5 kg, 6h sleep, high sodium dinner`
* **Trends:** Visualize your weight and sleep trends over the last 7 or 30 days.

### 3. Meal Planner & Cooking
* **Plan:** Navigate to the **Meal Planner** page to generate a 3-day meal plan tailored to your specific targets.
* **Cook:** Switch to the **Cooking View** for a kitchen-friendly interface that highlights recipes, quantities, and instructions.

### 4. Fuel•Up Coach
* Open the menu → **Coach**.
* Ask questions about nutrition, recipes, or training. The AI is context-aware and knows your calculated macros.
    * *Try asking:* "How do I adjust calories when my weight is stuck?"

### 5. Admin (Demo Only)
A seeded admin account is provided to demonstrate user management features (viewing users, resetting passwords, etc.).

* **Email:** `admin@example.com`
* **Password:** `admin123`
* **URL:** `/admin`

> ⚠️ **Warning:** Data is stored per-browser. Using a different browser or clearing your cache/storage will reset all accounts and data.

---

## 🧬 Data & Ingestion Scripts (Optional)

The app includes processed JSON files in `public/data/`, so you **do not** need to run these for basic development. If you wish to regenerate the datasets using raw data, use the scripts provided.

**Note:** These scripts require valid API keys (OpenAI/USDA) and can be memory-intensive.

### Available Scripts

| Script | Command | Description |
| :--- | :--- | :--- |
| **Build Food Data** | `npm run food:build` | Maps ingredients to USDA foods and estimates recipe macros. |
| **Publish Data** | `npm run food:publish-jsonl` | Writes final JSON assets to `public/data`. |
| **Clean Data** | `npm run clean-food` | Removes existing outputs from `public/data` and `data/out`. |
| **Run All** | `npm run prepare-food` | Runs the full build and publish pipeline. |

### Running the Pipeline
If you encounter memory issues during the build process, increase the memory limit:

```bash
# Clean, Build, and Publish
npm run clean-food
export NODE_OPTIONS=--max-old-space-size=4096
npm run prepare-food

## 🔍 Linting

To run ESLint and check for code quality issues:

```bash
npm run lint

## ⚠️ Notes, Limitations & Future Directions

### Auth & Storage
This app uses **localStorage** as a simple, inspectable data layer suitable for a capstone project.
* **Current State:** Data is browser-bound and not encrypted.
* **Production Path:** For real deployment, you would swap this module for a proper backend (e.g., Postgres + Auth.js) to handle secure, multi-tenant data.

### API Usage
OpenAI and USDA API usage is intentionally scoped to specific features to manage complexity and cost:
1.  **Ingredient Normalization:** Standardizing raw text to food entities.
2.  **AI Body Log Parsing:** Converting natural language logs into structured data.
3.  **Coach Chat:** Providing context-aware nutrition advice.

> **Note:** Be mindful of rate limits and API costs when running these features extensively.

### Extensibility
Future iterations of this project could include:
* **Server-Side DB:** Migrate from browser storage to a persistent database (Postgres, PlanetScale, etc.).
* **History Tracking:** Add user-level history for past meal plans, recipes, and body logs.
* **Robust Auth:** Implement multi-user deployments with real authentication (e.g., Clerk, Supabase).
* **Advanced AI:** Fine-grained control over model prompts and system behavior.

---

## 📄 License

This project was created as part of **Ashoka University's Capstone Program**. It may include sample data and API integrations for educational use. Please check with the project authors before reusing or redistributing.

