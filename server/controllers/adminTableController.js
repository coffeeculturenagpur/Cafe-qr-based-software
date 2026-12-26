const mongoose = require("mongoose");
const Cafe = require("../models/Cafe");
const Table = require("../models/Table");
const { signTableToken } = require("../utils/tableToken");

const { toValidObjectId } = require("../utils/security");
const { getCafeIdFromRequest } = require("../utils/tenant");

const MAX_TABLES_PER_CAFE = 200;

exports.listTables = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const tables = await Table.find({ cafeId, isActive: true })
      .sort({ tableNumber: 1 })
      .lean();
    const withTokens = tables.map((t) => ({
      ...t,
      tableToken: signTableToken(cafeId, t.tableNumber),
    }));

    return res.json(withTokens);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.createTable = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const tableNumber = Number(req.body.tableNumber);
    if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > MAX_TABLES_PER_CAFE) {
      return res.status(400).json({ message: `tableNumber must be an integer between 1 and ${MAX_TABLES_PER_CAFE}` });
    }

    const cafe = await Cafe.findById(cafeId);
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });

    const existing = await Table.findOne({ cafeId, tableNumber });
    if (existing) {
      if (!existing.isActive) {
        existing.isActive = true;
        existing.status = "free";
        await existing.save();
        return res.status(201).json(existing);
      }
      return res.status(400).json({ message: "Table already exists" });
    }

    const created = await Table.create({
      cafeId: new mongoose.Types.ObjectId(cafeId),
      tableNumber,
      isActive: true,
    });

    if (tableNumber > Number(cafe.numberOfTables || 0)) {
      cafe.numberOfTables = tableNumber;
      await cafe.save();
    }

    return res.status(201).json({
      ...created.toObject(),
      tableToken: signTableToken(cafeId, tableNumber),
    });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.generateTables = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const cafe = await Cafe.findById(cafeId);
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });

    const requestedCount = Number(req.body.numberOfTables || cafe.numberOfTables || 0);
    if (!Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > MAX_TABLES_PER_CAFE) {
      return res.status(400).json({ message: `numberOfTables must be an integer between 1 and ${MAX_TABLES_PER_CAFE}` });
    }

    if (cafe.numberOfTables !== requestedCount) {
      cafe.numberOfTables = requestedCount;
      await cafe.save();
    }

    const existing = await Table.find({ cafeId }).select("tableNumber isActive").lean();
    const existingMap = new Map(existing.map((t) => [t.tableNumber, Boolean(t.isActive)]));

    const toCreate = [];
    const toReactivate = [];
    for (let i = 1; i <= requestedCount; i += 1) {
      if (!existingMap.has(i)) {
        toCreate.push({ cafeId: new mongoose.Types.ObjectId(cafeId), tableNumber: i });
      } else if (!existingMap.get(i)) {
        toReactivate.push(i);
      }
    }

    if (toCreate.length > 0) {
      await Table.insertMany(toCreate);
    }
    if (toReactivate.length > 0) {
      await Table.updateMany(
        { cafeId, tableNumber: { $in: toReactivate } },
        { $set: { isActive: true, status: "free" } }
      );
    }

    const tables = await Table.find({ cafeId, isActive: true }).sort({ tableNumber: 1 }).lean();
    const withTokens = tables.map((t) => ({
      ...t,
      tableToken: signTableToken(cafeId, t.tableNumber),
    }));
    return res.json({ created: toCreate.length, total: withTokens.length, tables: withTokens });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.deleteTable = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const id = toValidObjectId(req.params.id);
    if (!id) return res.status(400).json({ message: "Invalid table id" });
    const table = await Table.findOneAndDelete({ _id: id, cafeId }).select("_id").lean();
    if (!table) return res.status(404).json({ message: "Table not found" });

    return res.json({ message: "Table deleted" });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.deleteAllTables = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    await Table.deleteMany({ cafeId });
    await Cafe.findByIdAndUpdate(cafeId, { numberOfTables: 0 });

    return res.json({ message: "All tables deleted" });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};
