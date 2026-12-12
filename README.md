# RouteDeck Backend (Node.js + TypeScript + NestJS + MongoDB)

RouteDeck is an AI-powered travel-planning REST API backend built with **Node.js**, **TypeScript**, **NestJS**, and **MongoDB** (Mongoose), documented with **Swagger / OpenAPI**.

## Quick Start

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment**
   - Ensure `MONGO_URI` is set in `.env` (see `.env.example` for all supported variables).

3. **Seed initial Admin & Destinations**
   ```bash
   npm run seed
   ```

4. **Run the server**
   ```bash
   npm run start:dev
   ```
   - **API Base URL**: `http://localhost:3000/api/v1`
   - **Swagger Docs URL**: `http://localhost:3000/api/docs`

5. **Run End-to-End Tests**
   ```bash
   npm run test:e2e
   ```
