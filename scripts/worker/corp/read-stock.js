// worker/corp/read-stock.js: reads what the warehouses hold: materials per city, products.
// 21.60 GB (getMaterial, getProduct at 10 GB each). A read with no warehouse behind it
// throws and is left out (missing = nothing known), never failing the whole read.
// productStock: per-city product numbers our custom Market-TA.II prices from, same call.
// Args: id, JSON [[division, [city...], [material...], [product...], mainCity], ...].
// Answers once on CORP_REPLY: done data {division: {materials: {city: {name: Material}},
// products: {name: Product}, productStock: {city: {name: {stored, actualSellAmount,
// productionCost, productionAmount, desiredSellPrice}}}}}; ok false + why on a throw.

import { sendReply } from "/core/ports.js";
import { errorText, valueOrIfMissing } from "/core/helpers.js";

const FROM = "worker:corp-read-stock";

/** The list when it is an array, else an empty list. */
function listOrEmpty(value) {
  if (Array.isArray(value)) {
    return value;
  }
  return [];
}

/** @param {NS} ns */
export async function main(ns) {
  const id = String(valueOrIfMissing(ns.args[0], ""));
  let args = [];
  try {
    args = JSON.parse(String(valueOrIfMissing(ns.args[1], "[]")));
  } catch {
    args = [];
  }
  try {
    const out = {};
    for (const entry of listOrEmpty(args)) {
      const division = String(entry[0]);
      const cities = listOrEmpty(entry[1]);
      const names = listOrEmpty(entry[2]);
      const productNames = listOrEmpty(entry[3]);
      let mainCity = entry[4];
      if (!mainCity) {
        mainCity = cities[0];
      }
      if (!mainCity) {
        mainCity = "";
      }
      mainCity = String(mainCity);
      const materials = {};
      for (const city of cities) {
        const here = {};
        for (const name of names) {
          try {
            here[name] = ns.corporation.getMaterial(division, city, name);
          } catch {
            // no warehouse here yet, or a material this industry never touches
          }
        }
        materials[city] = here;
      }
      const products = {};
      const productStock = {};
      for (const name of productNames) {
        try {
          products[name] = ns.corporation.getProduct(division, mainCity, name);
        } catch {
          // discontinued between the books read and this one
        }
        for (const city of cities) {
          try {
            let product;
            if (city === mainCity) {
              product = products[name];
            } else {
              product = ns.corporation.getProduct(division, city, name);
            }
            if (!product) {
              continue;
            }
            if (!productStock[city]) {
              productStock[city] = {};
            }
            productStock[city][name] = {
              stored: product.stored,
              actualSellAmount: product.actualSellAmount,
              productionCost: product.productionCost,
              productionAmount: product.productionAmount,
              desiredSellPrice: product.desiredSellPrice,
            };
          } catch {
            // no warehouse in this city yet
          }
        }
      }
      out[division] = { materials, products, productStock };
    }
    await sendReply(
      ns,
      FROM,
      id,
      true,
      "",
      out,
    );
  } catch (err) {
    await sendReply(
      ns,
      FROM,
      id,
      false,
      errorText(err),
      null,
    );
  }
}
