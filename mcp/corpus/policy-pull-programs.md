---
synthetic: true
title: Pull Program Policy (fictional plant, approved v3)
type: policy
status: approved
---
# Pull Program Policy v3

This document is fictional demo content. The plant, people and suppliers do not exist.

## VMI eligibility
A part moves to vendor managed inventory (VMI) only when the supplier has a signed VMI agreement and EDI is enabled. Class AX parts qualify at a lead time of 8 weeks or more. Class AY parts qualify at a lead time of 12 weeks or more.
claim: vmi_min_lead_time_weeks_AY = 12
claim: vmi_requires_agreement = yes

## Supplier performance gate
Suppliers with on-time delivery below 90 percent are not offered VMI until a corrective plan is accepted by the Supply Chain Manager.
claim: vmi_min_supplier_otd_pct = 90

## Consignment
Consignment stock is an ownership transfer to the supplier. It is reported apart from inventory reduction and is never counted as a saving.

## Approval
Program changes are proposals. The Supply Chain Manager approves them. Planners do not change a program on their own.
