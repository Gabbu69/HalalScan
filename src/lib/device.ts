import { openDB } from "idb";
async function device() {
  return openDB("halalscan-local-extras", 1, {
    upgrade(db) {
      db.createObjectStore("data");
    },
  });
}
export async function get(k: string) {
  const db = await device();
  try {
    return await db.get("data", k);
  } finally {
    db.close();
  }
}
export async function put(k: string, v: unknown) {
  const db = await device();
  try {
    await db.put("data", v, k);
  } finally {
    db.close();
  }
}
export async function clearExtras() {
  const db = await device();
  try {
    await db.clear("data");
  } finally {
    db.close();
  }
}
