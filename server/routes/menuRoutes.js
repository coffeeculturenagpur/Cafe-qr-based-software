const express = require('express')
const router = express.Router();
const menuController = require('../controllers/menuController');
const { requireAuth, requireRole } = require('../middleware/auth');

// customer routes
router.get('/available', menuController.getAvailableItems);
router.get('/category/:category', menuController.getItemsByCategory);
router.get(
  '/:cafeId/staff',
  requireAuth,
  requireRole(['kitchen', 'staff', 'cafe_admin', 'super_admin']),
  menuController.getStaffMenuByCafe
);
router.patch(
  '/stock/:id',
  requireAuth,
  requireRole(['kitchen', 'staff', 'cafe_admin', 'super_admin']),
  menuController.updateCigaretteStock
);
router.get(
  '/cigarette-principal/:cafeId',
  requireAuth,
  requireRole(['kitchen', 'staff', 'cafe_admin', 'super_admin']),
  menuController.getCigarettePrincipalBalance
);
router.patch(
  '/cigarette-principal/:cafeId',
  requireAuth,
  requireRole(['kitchen', 'cafe_admin', 'super_admin']),
  menuController.updateCigarettePrincipalBalance
);
router.get(
  '/kitchen-stocks/:cafeId',
  requireAuth,
  requireRole(['kitchen', 'staff', 'cafe_admin', 'super_admin']),
  menuController.getKitchenStocks
);
router.patch(
  '/kitchen-stocks/:cafeId/principal',
  requireAuth,
  requireRole(['kitchen', 'cafe_admin', 'super_admin']),
  menuController.updateKitchenPrincipalBalance
);
router.post(
  '/kitchen-stocks/:cafeId/item',
  requireAuth,
  requireRole(['kitchen', 'cafe_admin', 'super_admin']),
  menuController.createKitchenStockItem
);
router.patch(
  '/kitchen-stocks/:cafeId/item',
  requireAuth,
  requireRole(['kitchen', 'cafe_admin', 'super_admin']),
  menuController.updateKitchenStockItem
);
router.delete(
  '/kitchen-stocks/:cafeId/item/:key',
  requireAuth,
  requireRole(['kitchen', 'cafe_admin', 'super_admin']),
  menuController.deleteKitchenStockItem
);
router.post(
  '/kitchen-stocks/:cafeId/reset',
  requireAuth,
  requireRole(['kitchen', 'cafe_admin', 'super_admin']),
  menuController.resetKitchenStocks
);
router.get('/:cafeId', menuController.getMenuByCafe);

//admin routes

router.post('/add', requireAuth, requireRole(['cafe_admin', 'super_admin']), menuController.adddMenuItem);
router.put('/update/:id', requireAuth, requireRole(['cafe_admin', 'super_admin']), menuController.updateMenuItem);
router.delete('/delete/:id', requireAuth, requireRole(['cafe_admin', 'super_admin']), menuController.deleteMenuItem);
router.patch('/toggle/:id', requireAuth, requireRole(['cafe_admin', 'super_admin']), menuController.toggleAvailability);

module.exports = router;
