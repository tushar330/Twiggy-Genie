CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT UNIQUE,
  password_hash TEXT,
  profile TEXT NOT NULL CHECK(json_valid(profile)),
  created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_owner ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE conversations (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK(json_valid(state))
);

-- Free-form restaurant descriptions never cross the import boundary.
CREATE TABLE restaurants (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  cuisine TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  rating REAL NOT NULL,
  open_hours TEXT NOT NULL,
  is_open INTEGER NOT NULL CHECK(is_open IN (0,1)),
  price_band INTEGER NOT NULL CHECK(price_band BETWEEN 1 AND 4)
);
CREATE INDEX restaurants_city ON restaurants(city, is_open, rating DESC);
CREATE TABLE dishes (
  id TEXT PRIMARY KEY NOT NULL,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name TEXT NOT NULL,
  veg_type TEXT NOT NULL CHECK(veg_type IN ('veg','egg','nonveg')),
  jain_friendly INTEGER NOT NULL CHECK(jain_friendly IN (0,1)),
  spice_level INTEGER NOT NULL CHECK(spice_level BETWEEN 0 AND 5),
  allergens TEXT NOT NULL CHECK(json_valid(allergens)),
  price INTEGER NOT NULL CHECK(price > 0),
  prep_minutes INTEGER NOT NULL CHECK(prep_minutes > 0),
  rating REAL NOT NULL
);
CREATE INDEX dishes_restaurant ON dishes(restaurant_id, price);

CREATE TABLE carts (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 0,
  constraints_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(constraints_json))
);
CREATE TABLE cart_items (
  user_id TEXT NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 100),
  PRIMARY KEY(user_id, dish_id)
);

CREATE TABLE confirmations (
  id_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  expires_at INTEGER NOT NULL,
  second_hash TEXT,
  used_at INTEGER,
  invalidated_at INTEGER
);
CREATE INDEX confirmations_owner ON confirmations(user_id, expires_at);

CREATE TABLE orders (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  restaurant_name TEXT NOT NULL,
  total INTEGER NOT NULL CHECK(total > 0),
  eta_minutes INTEGER NOT NULL,
  address TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX orders_owner ON orders(user_id, created_at DESC);
CREATE INDEX orders_active ON orders(status, created_at) WHERE status NOT IN ('CANCELLED','DELIVERED');
-- Immutable lines preserve receipt labels and prices across later catalog changes.
CREATE TABLE order_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL,
  item TEXT NOT NULL CHECK(json_valid(item)),
  PRIMARY KEY(order_id, dish_id)
);
CREATE TABLE order_events (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(order_id, status)
);
