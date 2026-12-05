const { z } = require('zod');

const id = z.coerce.number().int().positive();
const money = z.coerce.number().nonnegative();
const qty = z.coerce.number().positive();
const qtyNonNeg = z.coerce.number().nonnegative();
const idOptional = z.union([id, z.null()]).optional();

// ---- auth ----
const login = z.object({
  body: z.object({
    email: z.string().email().max(254),
    password: z.string().min(1).max(128)
  })
});

// ---- products / categories / warehouses ----
const productCreate = z.object({
  body: z.object({
    sku: z.string().min(1),
    barcode: z.string().optional().nullable(),
    name: z.string().min(1),
    category_id: id,
    product_type: z.enum(['raw_material', 'finished_good', 'spare_part']),
    unit: z.string().min(1),
    unit_cost: money.optional(),
    unit_price: money.optional(),
    reorder_level: qtyNonNeg.optional(),
    reorder_qty: qtyNonNeg.optional()
  })
});

const productUpdate = z.object({
  body: z.object({
    sku: z.string().min(1).optional(),
    barcode: z.string().optional().nullable(),
    name: z.string().min(1).optional(),
    category_id: id.optional(),
    product_type: z.enum(['raw_material', 'finished_good', 'spare_part']).optional(),
    unit: z.string().min(1).optional(),
    unit_cost: money.optional(),
    unit_price: money.optional(),
    reorder_level: qtyNonNeg.optional(),
    reorder_qty: qtyNonNeg.optional(),
    is_active: z.boolean().optional()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const categoryCreate = z.object({
  body: z.object({
    name: z.string().min(1),
    parent_id: idOptional,
    product_type: z.enum(['raw_material', 'finished_good', 'spare_part'])
  })
});

const warehouseCreate = z.object({
  body: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    type: z.enum(['raw_material', 'finished_goods', 'spare_parts', 'general']),
    location: z.string().optional().nullable(),
    manager_id: idOptional
  })
});

const warehouseUpdate = z.object({
  body: z.object({
    code: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    type: z.enum(['raw_material', 'finished_goods', 'spare_parts', 'general']).optional(),
    location: z.string().optional().nullable(),
    manager_id: idOptional,
    is_active: z.boolean().optional()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

// ---- inventory ----
const stockMovementCreate = z.object({
  body: z.object({
    product_id: id,
    warehouse_id: id,
    movement_type: z.enum(['IN', 'OUT']),
    quantity: qty,
    reference_type: z.enum(['purchase', 'production', 'sales', 'maintenance', 'transfer', 'adjustment']).optional(),
    reference_id: id.optional(),
    notes: z.string().optional().nullable()
  })
});

const stockTransferCreate = z.object({
  body: z.object({
    product_id: id,
    from_warehouse_id: id,
    to_warehouse_id: id,
    quantity: qty,
    notes: z.string().optional().nullable()
  }).refine((b) => b.from_warehouse_id !== b.to_warehouse_id, { message: 'from_warehouse_id and to_warehouse_id must differ' })
});

const stockCountCreate = z.object({
  body: z.object({
    product_id: id,
    warehouse_id: id,
    counted_quantity: qtyNonNeg,
    reason: z.string().trim().min(3).max(200),
    notes: z.string().max(2000).optional().nullable()
  })
});

const stockCountDecision = z.object({
  body: z.object({
    decision: z.enum(['approve', 'reject']),
    reason: z.string().trim().min(3).max(500)
  })
});

// ---- production ----
const machineCreate = z.object({
  body: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    type: z.enum(['RO_PLANT', 'FILLING_LINE', 'ICE_MACHINE', 'PACKAGING', 'GENERATOR', 'VEHICLE']),
    warehouse_id: idOptional,
    purchase_date: z.string().optional().nullable(),
    specifications: z.record(z.string(), z.any()).optional().nullable()
  })
});

const usageLogCreate = z.object({
  body: z.object({
    log_date: z.string().min(1),
    shift: z.enum(['Morning', 'Afternoon', 'Night']).optional().nullable(),
    hours_used: qtyNonNeg,
    output_quantity: qtyNonNeg.optional().nullable(),
    output_unit: z.string().optional().nullable(),
    notes: z.string().optional().nullable()
  })
});

const downtimeCreate = z.object({
  body: z.object({
    start_time: z.string().min(1),
    category: z.enum(['breakdown', 'scheduled_maintenance', 'power_outage', 'other']),
    reason: z.string().optional().nullable()
  })
});

const downtimeResolve = z.object({
  body: z.object({
    end_time: z.string().optional()
  })
});

const batchCreate = z.object({
  body: z.object({
    batch_number: z.string().min(1),
    production_type: z.enum(['RO_WATER', 'BOTTLING', 'ICE']),
    machine_id: id,
    product_id: idOptional,
    planned_qty: qtyNonNeg.optional(),
    unit: z.string().min(1),
    shift: z.enum(['Morning', 'Afternoon', 'Night']).optional().nullable(),
    start_time: z.string().optional().nullable(),
    destination_warehouse_id: idOptional,
    notes: z.string().optional().nullable()
  })
});

// Only allowed while status is 'planned' or 'in_progress' — completion is what
// posts stock movements, so anything before that is still a safe-to-edit draft.
const batchUpdate = z.object({
  body: z.object({
    product_id: idOptional,
    machine_id: id.optional(),
    planned_qty: qtyNonNeg.optional(),
    unit: z.string().min(1).optional(),
    shift: z.enum(['Morning', 'Afternoon', 'Night']).optional().nullable(),
    start_time: z.string().optional().nullable(),
    destination_warehouse_id: idOptional,
    notes: z.string().optional().nullable()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const batchComplete = z.object({
  body: z.object({
    actual_qty: qtyNonNeg,
    wastage_qty: qtyNonNeg.optional(),
    wastage_notes: z.string().optional().nullable(),
    variance_notes: z.string().trim().max(1000).optional().nullable(),
    materials_warehouse_id: idOptional,
    materials: z.array(z.object({
      product_id: id,
      quantity_used: qty,
      warehouse_id: id
    })).optional(),
    // Extra raw material lost on top of the BOM need (e.g. 20 preforms burst at blowing, 30 labels torn at labeling).
    material_wastage: z.array(z.object({
      product_id: id,
      wasted_qty: qtyNonNeg,
      stage: z.enum(['blow', 'filling', 'labeling', 'packaging', 'other']).optional().nullable(),
      reason: z.string().trim().max(500).optional().nullable()
    })).max(100).optional(),
    // QC must be resolved before completion. A passed batch still needs a
    // separate approval before output enters inventory.
    qc_status: z.enum(['passed', 'failed'])
  })
});

const productionOutputDecision = z.object({
  body: z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().min(3).max(500) })
});

// ---- bill of materials ----
// Editing a recipe: the same lines as a new one, replacing the old lines (the product itself never changes)
const bomUpdate = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    items: z.array(z.object({
      raw_material_product_id: id,
      quantity_per_unit: z.coerce.number().positive()
    })).min(1, 'At least one BOM line item is required')
  })
});
const bomCreate = z.object({
  body: z.object({
    product_id: id,
    name: z.string().min(1),
    items: z.array(z.object({
      raw_material_product_id: id,
      quantity_per_unit: z.coerce.number().positive()
    })).min(1, 'At least one BOM line item is required')
  })
});

// ---- sales ----
const orderItem = z.object({
  product_id: id,
  quantity: qty,
  unit_price: money,
  discount: money.optional()
});

const quotationCreate = z.object({
  body: z.object({
    customer_id: id,
    valid_until: z.string().optional().nullable(),
    items: z.array(orderItem).min(1, 'At least one item is required'),
    discount: money.optional(),
    tax: money.optional(),
    notes: z.string().optional().nullable(),
    cost_center_id: idOptional,
    project_id: idOptional
  })
});

// Only meaningful while the quotation is still 'draft' — nothing has been sent to the
// customer yet at that point, so a full replace of items/amounts is safe.
const quotationUpdate = z.object({
  body: z.object({
    customer_id: id.optional(),
    valid_until: z.string().optional().nullable(),
    items: z.array(orderItem).min(1, 'At least one item is required').optional(),
    discount: money.optional(),
    tax: money.optional(),
    notes: z.string().optional().nullable(),
    cost_center_id: idOptional,
    project_id: idOptional
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const quotationConvert = z.object({
  body: z.object({
    sale_type: z.enum(['cash', 'credit']).optional(),
    cash_payment_method: z.enum(['cash', 'bank_transfer', 'cheque']).optional(),
    delivery_date: z.string().optional().nullable()
  })
});

// ---- cost centers & projects ----
const costCenterCreate = z.object({
  body: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    type: z.enum(['production', 'sales', 'delivery', 'procurement', 'maintenance', 'warehouse', 'hr', 'finance', 'administration'])
  })
});

const costCenterUpdate = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    is_active: z.boolean().optional()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const projectCreate = z.object({
  body: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    customer_id: idOptional,
    cost_center_id: idOptional,
    start_date: z.string().optional().nullable(),
    end_date: z.string().optional().nullable(),
    budget_amount: money.optional(),
    notes: z.string().optional().nullable()
  }).refine((b) => !b.start_date || !b.end_date || b.end_date >= b.start_date, { message: 'The end date cannot be before the start date' })
});

const projectUpdate = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    customer_id: idOptional,
    cost_center_id: idOptional,
    start_date: z.string().optional().nullable(),
    end_date: z.string().optional().nullable(),
    budget_amount: money.optional(),
    status: z.enum(['active', 'on_hold', 'completed', 'cancelled']).optional(),
    notes: z.string().optional().nullable()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

// ---- vehicle & machine costs ----
const vehicleExpenseCreate = z.object({
  body: z.object({
    truck_id: id,
    category: z.enum(['fuel', 'repairs', 'tires', 'oil', 'driver_salary', 'insurance', 'parking', 'license', 'other']),
    amount: qty,
    expense_date: z.string().optional().nullable(),
    odometer_km: z.coerce.number().nonnegative().optional().nullable(),
    description: z.string().optional().nullable(),
    cost_center_id: idOptional,
    payment_method: z.enum(['cash', 'bank_transfer', 'cheque']).optional(),
    bank_account_id: idOptional
  })
});

const machineCostCreate = z.object({
  body: z.object({
    category: z.enum(['fuel_power', 'parts', 'labor', 'other']),
    amount: qty,
    cost_date: z.string().optional().nullable(),
    description: z.string().optional().nullable(),
    cost_center_id: idOptional,
    payment_method: z.enum(['cash', 'bank_transfer', 'cheque']).optional(),
    bank_account_id: idOptional
  })
});

// ---- route operations (Water Distribution Operating System) ----
// A route's stop list is built from already-approved Bulk Water sales orders,
// not a free customer picker — order_ids is the list of sales_orders to assign.
// No operator field — drivers record their own deliveries, no separate
// operator assignment happens at planning time.
const routeRunCreate = z.object({
  body: z.object({
    qaade_id: idOptional,
    route_date: z.string().optional().nullable(),
    truck_id: id,
    driver_id: id,
    salesman_id: idOptional,
    order_ids: z.array(id).optional()
  })
});

const routeRunUpdate = z.object({
  body: z.object({
    truck_id: id.optional(),
    driver_id: id.optional(),
    salesman_id: idOptional,
    order_ids: z.array(id).optional()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const routeLoadCreate = z.object({
  body: z.object({
    truck_id: id,
    warehouse_id: id,
    product_id: id,
    measured_liters: qty,
    seal_number: z.string().min(1)
  })
});

const routeReturnCreate = z.object({
  body: z.object({
    warehouse_id: id,
    measured_liters: qtyNonNeg
  })
});

const exceptionCreate = z.object({
  body: z.object({
    type: z.enum(['shortage', 'leakage', 'customer_dispute', 'wrong_delivery', 'missing_payment', 'damaged_goods']),
    route_run_id: idOptional,
    route_stop_id: idOptional,
    truck_id: idOptional,
    payment_id: idOptional,
    description: z.string().optional().nullable(),
    quantity: z.coerce.number().positive().optional().nullable(),
    amount: money.optional().nullable()
  }).superRefine((body, ctx) => {
    if (body.type === 'damaged_goods') {
      if (!body.route_run_id && !body.route_stop_id) ctx.addIssue({ code: 'custom', path: ['route_run_id'], message: 'Damaged goods must be linked to a route or route stop' });
      if (!body.quantity) ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Enter the quantity damaged' });
      if (!body.description?.trim()) ctx.addIssue({ code: 'custom', path: ['description'], message: 'Describe the damage and item' });
    }
  })
});

const exceptionResolve = z.object({
  body: z.object({
    resolution_notes: z.string().trim().min(3).max(2000)
  })
});

const exceptionInvestigate = z.object({
  body: z.object({ investigation_notes: z.string().trim().min(3).max(2000) })
});

const cashReconcile = z.object({
  body: z.object({
    actual_cash: money,
    actual_mobile_money: money.optional(),
    actual_bank: money.optional(),
    notes: z.string().optional().nullable()
  })
});

const waterReconcile = z.object({
  body: z.object({
    returned_liters: qtyNonNeg
  })
});

const salesOrderCreate = z.object({
  body: z.object({
    customer_id: id,
    delivery_date: z.string().optional().nullable(),
    items: z.array(orderItem).min(1, 'At least one item is required'),
    discount: money.optional(),
    tax: money.optional(),
    delivery_fee: money.optional(),
    sale_type: z.enum(['cash', 'credit']).optional(),
    cash_payment_method: z.enum(['cash', 'bank_transfer', 'cheque']).optional(),
    notes: z.string().optional().nullable(),
    cost_center_id: idOptional,
    project_id: idOptional,
    customer_tank_id: idOptional,
    priority: z.enum(['low', 'normal', 'high', 'urgent', 'emergency']).optional()
  })
});

// Only meaningful while the order is still 'pending' — nothing has posted to the
// ledger yet at that point, so a full replace of items/amounts is safe.
const salesOrderUpdate = z.object({
  body: z.object({
    customer_id: id.optional(),
    delivery_date: z.string().optional().nullable(),
    items: z.array(orderItem).min(1, 'At least one item is required').optional(),
    discount: money.optional(),
    tax: money.optional(),
    delivery_fee: money.optional(),
    notes: z.string().optional().nullable(),
    cost_center_id: idOptional,
    project_id: idOptional
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

// Shared by every module's "Reverse" action.
const reverseRequest = z.object({
  body: z.object({
    reason: z.string().optional().nullable()
  })
});

const dispatchCreate = z.object({
  body: z.object({
    truck_id: id,
    driver_id: id,
    warehouse_id: idOptional,
    delivery_address: z.string().optional().nullable(),
    truck_load_id: idOptional,
    customer_tank_id: idOptional
  }).refine((b) => b.warehouse_id || b.truck_load_id, {
    message: 'Either warehouse_id or truck_load_id is required'
  })
});

const deliveryStatusUpdate = z.object({
  body: z.object({
    status: z.enum(['scheduled', 'in_transit', 'delivered', 'failed']),
    pod_reference: z.string().optional().nullable(),
    last_known_lat: z.coerce.number().optional().nullable(),
    last_known_lng: z.coerce.number().optional().nullable()
  })
});

const deliveryConfirm = z.object({
  body: z.object({
    quantity_delivered: qty,
    signature_name: z.string().min(1, 'Customer signature/name is required'),
    last_known_lat: z.coerce.number().optional().nullable(),
    last_known_lng: z.coerce.number().optional().nullable(),
    pod_reference: z.string().optional().nullable()
  })
});

// ---- customer tanks ----
const tankCreate = z.object({
  body: z.object({
    tank_code: z.string().min(1),
    tank_name: z.string().optional().nullable(),
    customer_id: id,
    tank_type: z.enum(['tank', 'drum', 'underground_reservoir']),
    capacity_liters: qty,
    barcode: z.string().optional().nullable(),
    location: z.string().optional().nullable(),
    installed_date: z.string().optional().nullable(),
    notes: z.string().optional().nullable()
  })
});

const tankUpdate = z.object({
  body: z.object({
    tank_code: z.string().min(1).optional(),
    tank_name: z.string().optional().nullable(),
    tank_type: z.enum(['tank', 'drum', 'underground_reservoir']).optional(),
    capacity_liters: qty.optional(),
    barcode: z.string().optional().nullable(),
    location: z.string().optional().nullable(),
    installed_date: z.string().optional().nullable(),
    status: z.enum(['active', 'inactive']).optional(),
    notes: z.string().optional().nullable()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const tankMaintenanceCreate = z.object({
  body: z.object({
    log_date: z.string().optional().nullable(),
    description: z.string().optional().nullable(),
    cost: money.optional()
  })
});

// ---- tanker loading ----
const truckLoadCreate = z.object({
  body: z.object({
    truck_id: id,
    product_id: id,
    warehouse_id: id,
    // 0 (or omitted) is valid here — it means "open this Route Session using
    // the truck's existing remaining stock, don't deduct anything new from
    // the warehouse". The route handler itself enforces that 0 is only
    // accepted when the truck actually has existing stock to fall back on.
    quantity_loaded: z.coerce.number().min(0).optional(),
    notes: z.string().optional().nullable()
  })
});

const truckLoadReconcile = z.object({
  body: z.object({
    actual_remaining: z.coerce.number().nonnegative().refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use no more than two decimal places'),
    returned_liters: z.coerce.number().nonnegative().refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use no more than two decimal places').optional(),
    reason: z.enum(['delivered_not_recorded', 'spillage', 'leakage', 'returned_to_warehouse', 'other']).optional(),
    note: z.string().trim().max(1000).optional().nullable()
  })
});

const paymentCreate = z.object({
  body: z.object({
    amount: qty,
    method: z.enum(['cash', 'bank_transfer', 'cheque', 'credit']),
    reference_number: z.string().optional().nullable(),
    payment_date: z.string().optional().nullable(),
    bank_account_id: idOptional
  })
});

const customerCreate = z.object({
  body: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    type: z.enum(['retail', 'wholesale', 'distributor', 'tanker']),
    phone: z.string().optional().nullable(),
    email: z.string().email().optional().nullable().or(z.literal('')),
    address: z.string().optional().nullable(),
    city: z.string().optional().nullable(),
    credit_limit: money.optional(),
    payment_terms_days: z.coerce.number().int().nonnegative().optional(),
    sales_rep_id: idOptional,
    qaade_id: idOptional,
    business_line: z.enum(['ice', 'bottled_water', 'both', 'bulk_water']).nullable().optional()
  })
});

const customerUpdate = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    type: z.enum(['retail', 'wholesale', 'distributor', 'tanker']).optional(),
    phone: z.string().optional().nullable(),
    email: z.string().email().optional().nullable().or(z.literal('')),
    address: z.string().optional().nullable(),
    city: z.string().optional().nullable(),
    credit_limit: money.optional(),
    payment_terms_days: z.coerce.number().int().nonnegative().optional(),
    sales_rep_id: idOptional,
    qaade_id: idOptional,
    business_line: z.enum(['ice', 'bottled_water', 'both', 'bulk_water']).nullable().optional(),
    status: z.enum(['active', 'inactive', 'suspended', 'closed']).optional(),
    is_active: z.boolean().optional()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

// ---- qaades ----
const qaadeCreate = z.object({
  body: z.object({
    qaade_code: z.string().min(1),
    name: z.string().min(1),
    area: z.string().optional().nullable(),
    collector_id: idOptional,
    truck_id: idOptional,
    notes: z.string().optional().nullable()
  })
});

const qaadeUpdate = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    area: z.string().optional().nullable(),
    collector_id: idOptional,
    truck_id: idOptional,
    status: z.enum(['active', 'inactive']).optional(),
    notes: z.string().optional().nullable()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const truckCreate = z.object({
  body: z.object({
    plate_number: z.string().min(1),
    model: z.string().optional().nullable(),
    capacity: money.optional(),
    capacity_unit: z.string().optional().nullable(),
    assigned_driver_id: idOptional,
    assigned_salesman_id: idOptional
  })
});

// ---- procurement ----
const supplierCreate = z.object({
  body: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    category: z.enum(['raw_material', 'packaging', 'spare_part', 'chemicals']).optional().nullable(),
    contact_person: z.string().optional().nullable(),
    phone: z.string().optional().nullable(),
    email: z.string().email().optional().nullable().or(z.literal('')),
    address: z.string().optional().nullable()
  })
});

const purchaseItem = z.object({
  product_id: id,
  quantity_ordered: qty,
  unit_cost: money
});

const purchaseOrderCreate = z.object({
  body: z.object({
    supplier_id: id,
    expected_date: z.string().optional().nullable(),
    items: z.array(purchaseItem).min(1, 'At least one item is required'),
    notes: z.string().optional().nullable(),
    cost_center_id: idOptional,
    project_id: idOptional
  })
});

// Only allowed before any goods have been received against the PO.
const purchaseOrderUpdate = z.object({
  body: z.object({
    supplier_id: id.optional(),
    expected_date: z.string().optional().nullable(),
    items: z.array(purchaseItem).min(1, 'At least one item is required').optional(),
    notes: z.string().optional().nullable(),
    cost_center_id: idOptional,
    project_id: idOptional
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const receiveItem = z.object({
  purchase_item_id: id,
  quantity_received: qty,
  condition: z.enum(['good', 'damaged', 'rejected']).optional(),
  notes: z.string().max(500).optional().nullable()
});

const purchaseOrderReceive = z.object({
  body: z.object({
    items: z.array(receiveItem).min(1, 'At least one item is required'),
    warehouse_id: id,
    notes: z.string().optional().nullable(),
    delivery_note_no: z.string().max(60).optional().nullable()
  })
});

const supplierPerformanceCreate = z.object({
  body: z.object({
    supplier_id: id,
    purchase_order_id: id,
    on_time_delivery: z.boolean(),
    quality_rating: z.coerce.number().int().min(1).max(5),
    notes: z.string().optional().nullable()
  })
});

// ---- maintenance ----
const maintenanceScheduleCreate = z.object({
  body: z.object({
    machine_id: id,
    maintenance_type: z.enum(['preventive', 'corrective']),
    frequency_days: z.coerce.number().int().positive().optional().nullable(),
    last_done_date: z.string().optional().nullable(),
    next_due_date: z.string().optional().nullable(),
    assigned_to: idOptional,
    description: z.string().optional().nullable()
  })
});

const maintenanceLogCreate = z.object({
  body: z.object({
    machine_id: id,
    schedule_id: idOptional,
    downtime_id: idOptional,
    type: z.enum(['preventive', 'corrective', 'breakdown_repair']),
    cost_center_id: idOptional,
    description: z.string().optional().nullable(),
    cost: money.optional(),
    parts_used: z.array(z.object({
      product_id: id,
      quantity: qty,
      warehouse_id: id
    })).optional()
  })
});

// ---- finance ----
const expenseCreate = z.object({
  body: z.object({
    category_id: id,
    amount: qty,
    expense_date: z.string().optional().nullable(),
    description: z.string().optional().nullable(),
    related_reference_type: z.string().optional().nullable(),
    related_reference_id: id.optional().nullable(),
    payment_method: z.enum(['cash', 'bank_transfer', 'cheque']).optional(),
    bank_account_id: idOptional,
    // Every expense must belong to a cost center — there's no sensible default for a
    // generic expense the way there is for a sale (CC-SALES) or a PO (CC-PROC).
    cost_center_id: id,
    project_id: idOptional
  })
});

// ---- accounting ----
const coaAccountCreate = z.object({
  body: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    account_type: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
    parent_id: idOptional
  })
});

const coaAccountUpdate = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    parent_id: idOptional,
    is_active: z.boolean().optional()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const journalLine = z.object({
  account_id: id,
  debit: qtyNonNeg.optional(),
  credit: qtyNonNeg.optional(),
  description: z.string().optional().nullable(),
  customer_id: idOptional,
  supplier_id: idOptional
});

const journalEntryCreate = z.object({
  body: z.object({
    entry_date: z.string().optional().nullable(),
    description: z.string().optional().nullable(),
    status: z.enum(['draft', 'posted']).optional(),
    lines: z.array(journalLine).min(2, 'At least two lines are required')
  })
});

// Only allowed while status = 'draft'.
const journalEntryUpdate = z.object({
  body: z.object({
    entry_date: z.string().optional().nullable(),
    description: z.string().optional().nullable(),
    lines: z.array(journalLine).min(2, 'At least two lines are required')
  })
});

const cashEntryCreate = z.object({
  body: z.object({
    entry_date: z.string().optional().nullable(),
    description: z.string().optional().nullable(),
    amount: qty,
    other_account_id: id, // the non-cash side of the entry (e.g. Owner's Capital, an expense account, Sales Revenue)
    bank_account_id: idOptional, // omit to use Cash on Hand
    customer_id: idOptional,
    supplier_id: idOptional
  })
});

const bankAccountCreate = z.object({
  body: z.object({
    name: z.string().min(1),
    bank_name: z.string().optional().nullable(),
    account_number: z.string().optional().nullable(),
    opening_balance: money.optional()
  })
});

const supplierPaymentCreate = z.object({
  body: z.object({
    amount: qty,
    payment_date: z.string().optional().nullable(),
    method: z.enum(['cash', 'bank_transfer', 'cheque']),
    bank_account_id: idOptional,
    reference_number: z.string().optional().nullable()
  })
});

const supplierInvoiceCreate = z.object({
  body: z.object({
    purchase_order_id: id,
    supplier_invoice_no: z.string().trim().min(1).max(80),
    invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    subtotal: money,
    total_amount: money,
    notes: z.string().trim().max(2000).optional().nullable(),
    lines: z.array(z.object({
      purchase_item_id: id,
      quantity: qty,
      unit_price: money,
      line_total: money
    })).min(1).max(100)
  })
});

const supplierInvoicePaymentCreate = z.object({
  body: z.object({
    amount: qty,
    payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    method: z.enum(['cash', 'bank_transfer', 'cheque']),
    bank_account_id: idOptional,
    reference_number: z.string().trim().max(60).optional().nullable()
  })
});
const supplierPaymentDecision = z.object({
  body: z.object({
    decision: z.enum(['approve', 'reject']),
    comments: z.string().trim().max(2000).optional().nullable()
  }).refine((v) => v.decision !== 'reject' || Boolean(v.comments?.trim()), 'A rejection reason is required')
});

const budgetCreate = z.object({
  body: z.object({
    account_id: id,
    fiscal_year_id: id,
    period_month: z.coerce.number().int().min(1).max(12),
    budgeted_amount: money
  })
});

const fiscalYearCreate = z.object({
  body: z.object({
    name: z.string().min(1),
    start_date: z.string().min(1),
    end_date: z.string().min(1)
  })
});

// ---- users ----
const userCreate = z.object({
  body: z.object({
    employee_code: z.string().min(1),
    full_name: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    role_id: id,
    department: z.string().optional().nullable(),
    department_id: idOptional,
    phone: z.string().optional().nullable(),
    assigned_warehouse_id: idOptional,
    supervisor_id: idOptional
  })
});

const userUpdate = z.object({
  body: z.object({
    full_name: z.string().min(1).optional(),
    email: z.string().email().optional(),
    role_id: id.optional(),
    department: z.string().optional().nullable(),
    department_id: idOptional,
    phone: z.string().optional().nullable(),
    assigned_warehouse_id: idOptional,
    warehouse_ids: z.array(id).max(30).optional(),
    supervisor_id: idOptional,
    is_active: z.boolean().optional(),
    commission_rate: z.coerce.number().min(0).max(100).optional().nullable()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});

const passwordRule = z.string().min(8, 'Password must be at least 8 characters').max(128);
// Admin reset: the new password is typed twice. The full policy (12+ characters, not common, not the e-mail name) is
// checked in the route, where the target's e-mail is known. Messages never echo the value.
const userPasswordReset = z.object({
  body: z.object({
    password: z.string().max(128, 'Password must be at most 128 characters'),
    password_confirmation: z.string().max(128, 'Password must be at most 128 characters')
  }).strict().refine((b) => b.password === b.password_confirmation, { message: 'The two passwords do not match', path: ['password_confirmation'] })
});
const passwordChange = z.object({ body: z.object({ current_password: z.string().min(1), new_password: passwordRule }) });
const supplierUpdate = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    category: z.enum(['raw_material', 'packaging', 'spare_part', 'chemicals']).optional().nullable(),
    contact_person: z.string().optional().nullable(),
    phone: z.string().optional().nullable(),
    email: z.string().email().optional().nullable().or(z.literal('')),
    address: z.string().optional().nullable(),
    payment_terms_days: z.coerce.number().int().min(0).max(365).optional(),
    is_active: z.boolean().optional()
  }).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' })
});
const truckUpdate = z.object({
  body: z.object({
    plate_number: z.string().min(1).optional(),
    model: z.string().optional().nullable(),
    assigned_driver_id: idOptional,
    assigned_salesman_id: idOptional,
    status: z.enum(['active', 'maintenance', 'inactive']).optional(),
    notes: z.string().optional().nullable(),
    reason: z.string().optional().nullable()
  })
});

// ---- backups ----
const restoreBackupConfirm = z.object({
  body: z.object({
    confirm: z.literal('RESTORE', { message: 'Send { "confirm": "RESTORE" } to acknowledge this will overwrite the live database' })
  })
});

// ---- procurement: requisitions ----
const requisitionLine = z.object({
  product_id: idOptional,
  item_name: z.string().trim().min(1, 'Item is required').max(200),
  description: z.string().max(2000).optional().nullable(),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  unit: z.string().trim().min(1, 'Unit is required').max(20),
  estimated_unit_cost: z.coerce.number().min(0).default(0)
});
// An emergency request must say why it cannot wait: a real justification and the date it is needed by.
const emergencyRule = (b, ctx) => {
  if (b.priority !== 'emergency') return;
  if ((b.justification || '').length < 20) ctx.addIssue({ code: 'custom', path: ['justification'], message: 'Emergency requests need a justification of at least 20 characters' });
  if (!b.required_date) ctx.addIssue({ code: 'custom', path: ['required_date'], message: 'Emergency requests need a required-by date' });
};
const requisitionBody = {
  department_id: idOptional,
  title: z.string().trim().min(3, 'Title is required').max(200),
  justification: z.string().trim().min(5, 'Justification is required').max(4000),
  priority: z.enum(['low', 'normal', 'high', 'urgent', 'emergency']).default('normal'),
  required_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional().nullable(),
  lines: z.array(requisitionLine).min(1, 'At least one line item is required').max(100)
};
const requisitionCreate = z.object({ body: z.object({ ...requisitionBody, submit: z.boolean().optional() }).superRefine(emergencyRule) });
const requisitionUpdate = z.object({ body: z.object(requisitionBody).superRefine(emergencyRule) });
const requisitionDecision = z.object({
  body: z.object({
    decision: z.enum(['approve', 'reject', 'revision']),
    comments: z.string().trim().max(2000).optional().nullable()
  })
});
const requisitionAssign = z.object({ body: z.object({ assigned_to: id, comments: z.string().trim().max(2000).optional().nullable() }) });
const requisitionCancel = z.object({ body: z.object({ comments: z.string().trim().max(2000).optional().nullable() }) });

// ---- procurement: sourcing (phase 2) ----
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const quotationRequest = z.object({ body: z.object({ supplier_ids: z.array(id).min(1).max(10), valid_until: isoDate.optional().nullable() }) });
const quotationRecord = z.object({
  body: z.object({
    delivery_days: z.coerce.number().int().min(0).max(365),
    payment_terms_days: z.coerce.number().int().min(0).max(365),
    quality_rating: z.coerce.number().int().min(1).max(5).optional().nullable(),
    valid_until: isoDate.optional().nullable(),
    notes: z.string().max(2000).optional().nullable(),
    lines: z.array(z.object({ requisition_line_id: id, unit_price: z.coerce.number().min(0, 'Unit price cannot be negative') })).min(1)
  })
});
const supplierSelection = z.object({ body: z.object({ quotation_id: id, justification: z.string().trim().max(2000).optional().nullable() }) });
const lineProducts = z.object({ body: z.object({ mappings: z.array(z.object({ line_id: id, product_id: id })).min(1).max(100) }) });
const poFromRequisition = z.object({ body: z.object({ expected_date: isoDate.optional().nullable(), notes: z.string().max(2000).optional().nullable() }) });

// ---- procurement: material issuing (phase 3) ----
const issueCreate = z.object({ body: z.object({
  requisition_id: id, warehouse_id: id, notes: z.string().max(1000).optional().nullable(),
  lines: z.array(z.object({ requisition_line_id: id, quantity: z.coerce.number().positive() })).min(1).max(100)
}) });
const issueConfirm = z.object({ body: z.object({ decision: z.enum(['confirm', 'dispute']), comments: z.string().trim().max(2000).optional().nullable() }) });

// ---- blow moulding (station before the filling line) ----
const BLOW_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const STATIONS = ['blow', 'filling', 'labeling', 'packaging', 'other'];
const productionWorkerCreate = z.object({
  body: z.object({
    code: z.string().trim().min(1).max(30),
    full_name: z.string().trim().min(2).max(120),
    station: z.enum(STATIONS).optional(),
    phone: z.string().trim().max(30).optional().nullable()
  })
});
const productionWorkerUpdate = z.object({
  body: z.object({
    full_name: z.string().trim().min(2).max(120).optional(),
    station: z.enum(STATIONS).optional(),
    phone: z.string().trim().max(30).optional().nullable(),
    is_active: z.boolean().optional()
  })
});
const blowRuleUpdate = z.object({ body: z.object({ free_allowance: qtyNonNeg.refine((v) => v <= 100000, 'Too large') }) });
const blowLogCreate = z.object({
  body: z.object({
    log_date: BLOW_DATE,
    shift: z.string().trim().max(20).optional().nullable(),
    worker_id: id,
    machine_id: idOptional,
    preform_product_id: id,
    bottle_product_id: id,
    raw_warehouse_id: id,
    bottle_warehouse_id: id,
    good_qty: qtyNonNeg,
    damaged_qty: qtyNonNeg.optional(),
    damage_reason: z.string().trim().max(500).optional().nullable()
  })
});
const blowLogBulk = z.object({
  body: z.object({
    log_date: BLOW_DATE,
    shift: z.string().trim().max(20).optional().nullable(),
    machine_id: idOptional,
    preform_product_id: id,
    bottle_product_id: id,
    raw_warehouse_id: id,
    bottle_warehouse_id: id,
    rows: z.array(z.object({
      worker_id: id,
      good_qty: qtyNonNeg,
      damaged_qty: qtyNonNeg.optional(),
      damage_reason: z.string().trim().max(500).optional().nullable()
    })).min(1, 'Add at least one worker').max(50)
  })
});
const blowLogDecision = z.object({ body: z.object({ decision: z.enum(['approve', 'waive']), note: z.string().trim().min(3).max(500) }) });
const blowLogVoid = z.object({ body: z.object({ reason: z.string().trim().min(3).max(500) }) });

module.exports = {
  productionWorkerCreate, productionWorkerUpdate, blowRuleUpdate, blowLogCreate, blowLogBulk, blowLogDecision, blowLogVoid,
  login,
  productCreate, productUpdate, categoryCreate,
  warehouseCreate, warehouseUpdate,
  stockMovementCreate, stockTransferCreate, stockCountCreate, stockCountDecision,
  machineCreate, usageLogCreate, downtimeCreate, downtimeResolve, batchCreate, batchUpdate, batchComplete, productionOutputDecision,
  salesOrderCreate, salesOrderUpdate, dispatchCreate, deliveryStatusUpdate, deliveryConfirm, paymentCreate, customerCreate, customerUpdate, truckCreate,
  quotationCreate, quotationUpdate, quotationConvert,
  costCenterCreate, costCenterUpdate, projectCreate, projectUpdate,
  vehicleExpenseCreate, machineCostCreate,
  routeRunCreate, routeRunUpdate, routeLoadCreate, routeReturnCreate,
  exceptionCreate, exceptionResolve, exceptionInvestigate, cashReconcile, waterReconcile,
  tankCreate, tankUpdate, tankMaintenanceCreate, truckLoadCreate, truckLoadReconcile,
  bomCreate, bomUpdate,
  qaadeCreate, qaadeUpdate,
  supplierCreate, purchaseOrderCreate, purchaseOrderUpdate, purchaseOrderReceive, supplierPerformanceCreate,
  maintenanceScheduleCreate, maintenanceLogCreate,
  expenseCreate,
  coaAccountCreate, coaAccountUpdate, journalEntryCreate, journalEntryUpdate, cashEntryCreate, bankAccountCreate,
  supplierPaymentCreate, supplierInvoiceCreate, supplierInvoicePaymentCreate, supplierPaymentDecision, budgetCreate, fiscalYearCreate,
  reverseRequest,
  userCreate, userUpdate, userPasswordReset, passwordChange, supplierUpdate, truckUpdate,
  restoreBackupConfirm,
  requisitionCreate, requisitionUpdate, requisitionDecision, requisitionAssign, requisitionCancel,
  quotationRequest, quotationRecord, supplierSelection, lineProducts, poFromRequisition, issueCreate, issueConfirm
};
