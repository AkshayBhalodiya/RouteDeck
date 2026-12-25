export default () => ({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '3000', 10),
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  mobileAppUrl: process.env.MOBILE_APP_URL || 'http://localhost:8080',
  mongo: {
    uri: (process.env.MONGO_URI || 'mongodb://localhost:27017/routedeck').trim(),
    dbName: (process.env.MONGO_DB_NAME || 'routedeck').trim(),
  },
  jwt: {
    accessSecret:
      process.env.JWT_ACCESS_SECRET || 'routedeck-dev-access-secret-change-me',
    refreshSecret:
      process.env.JWT_REFRESH_SECRET || 'routedeck-dev-refresh-secret-change-me',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
    accessExpiresInSeconds: 900,
  },
  auth: {
    requireEmailVerification:
      process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
  },
  mail: {
    host: process.env.MAIL_HOST || '',
    port: parseInt(process.env.MAIL_PORT || '587', 10),
    user: process.env.MAIL_USERNAME || '',
    pass: process.env.MAIL_PASSWORD || '',
    from: process.env.MAIL_FROM || 'no-reply@routedeck.com',
  },
  ai: {
    provider: process.env.AI_PROVIDER || 'openai',
    apiKey: process.env.AI_API_KEY || '',
    model: process.env.AI_MODEL || 'gpt-4o-mini',
  },
  maps: {
    provider: process.env.MAPS_PROVIDER || 'osm',
    apiKey: process.env.MAPS_API_KEY || '',
  },
  placeLookup: {
    // Admin "Fetch details" in the place editor (https://www.geoapify.com, free plan: 3,000 credits/day).
    geoapifyApiKey: (process.env.GEOAPIFY_API_KEY || '').trim(),
    // Countries new destinations come from, as ISO codes ("in", or "in,np"). Empty: anywhere.
    destinationCountries: (process.env.DESTINATION_COUNTRIES ?? 'in').trim().toLowerCase(),
  },
  wikimedia: {
    // Contact shown to Wikimedia in the User-Agent of Wikipedia requests (a URL or email).
    // Falls back to APP_URL when that is an https:// address.
    contact: (process.env.WIKIMEDIA_CONTACT || '').trim(),
  },
  weather: {
    provider: process.env.WEATHER_PROVIDER || 'open-meteo',
    apiKey: process.env.WEATHER_API_KEY || '',
  },
  currency: {
    provider: process.env.CURRENCY_PROVIDER || 'frankfurter',
    apiKey: process.env.CURRENCY_API_KEY || '',
  },
  flights: {
    provider: process.env.FLIGHT_PROVIDER || 'amadeus',
    apiKey: process.env.FLIGHT_API_KEY || '',
    apiSecret: process.env.FLIGHT_API_SECRET || '',
  },
  hotels: {
    provider: process.env.HOTEL_PROVIDER || 'amadeus',
    apiKey: process.env.HOTEL_API_KEY || '',
    apiSecret: process.env.HOTEL_API_SECRET || '',
  },
  activities: {
    provider: process.env.ACTIVITY_PROVIDER || 'amadeus',
    apiKey: process.env.ACTIVITY_API_KEY || '',
    apiSecret: process.env.ACTIVITY_API_SECRET || '',
  },
  retention: {
    purgeEnabled: process.env.ACCOUNT_PURGE_ENABLED === 'true',
    retentionDays: parseInt(process.env.ACCOUNT_PURGE_RETENTION_DAYS || '30', 10),
  },
});
