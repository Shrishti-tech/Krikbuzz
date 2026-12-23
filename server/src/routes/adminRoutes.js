const express = require("express");
const { authenticate, authorize } = require("../middleware/auth");
const { aiService } = require("../services/aiService");

const router = express.Router();
router.get("/ai/status", authenticate, authorize("admin"), (req, res) => {
  res.json(aiService.status());
});

module.exports = router;
