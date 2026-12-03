import test from "node:test";
import assert from "node:assert/strict";
import {DASHBOARD_STYLES,DASHBOARD_PREVIEW,buildDashboardOverview,dashboardAmount,dashboardStyle,isDashboardStyle} from "../lib/client-dashboard-appearance.js";

test("style ids are allowlisted and old clients retain Classic",()=>{
  assert.deepEqual(DASHBOARD_STYLES.map(s=>s.id),["classic","donut","bento","compact","dark","action"]);
  assert.equal(dashboardStyle(undefined),"classic");
  assert.equal(dashboardStyle("invalid"),"classic");
  assert.equal(isDashboardStyle({id:"dark"}),false);
  assert.equal(isDashboardStyle("__proto__"),false);
});
test("reference values compute independent spend and available percentages",()=>{
  const {budget,hoursUsed,time,review}=DASHBOARD_PREVIEW;
  assert.equal(hoursUsed,4.69);
  assert.equal(dashboardAmount(budget.remaining,budget),"$538.85");
  assert.ok(Math.abs(budget.percent-28.153333333333)<1e-8);
  assert.ok(Math.abs(budget.availablePercent-71.846666666667)<1e-8);
  assert.equal(budget.range,"Dec 1 – 31, 2026");
  assert.equal(budget.reset,"Jan 1, 2027");
  assert.equal(time.value,11.97);
  assert.equal(review.count,6);
});
test("unknown, zero and over-limit values stay distinct",()=>{
  const missing=buildDashboardOverview();
  assert.equal(missing.hoursUsed,null);assert.equal(missing.budget.remaining,null);assert.equal(missing.budget.visualPercent,null);
  assert.equal(missing.review.count,null);
  const zero=buildDashboardOverview({data:{hours:{used:0,limit:0,remaining:0,budgetSpent:0}}});
  assert.equal(zero.hoursUsed,0);assert.equal(zero.budget.remaining,0);assert.equal(zero.budget.percent,null);
  const over=buildDashboardOverview({data:{hours:{used:12,limit:10,remaining:0,budgetSpent:12}}});
  assert.equal(over.budget.percent,120);assert.equal(over.budget.visualPercent,100);
  const blank=buildDashboardOverview({data:{hours:{used:"",limit:"",remaining:false}}});
  assert.equal(blank.hoursUsed,null);assert.equal(blank.budget.remaining,null);
});
test("hour budget period spend is not substituted with monthly tracking",()=>{
  const weekly={hours:{used:50,limit:10,remaining:8,budgetSpent:2,limitSource:"hubstaff_budget_history",
    budgetRecurrence:"weekly",budgetPeriodStart:"2026-12-01",budgetPeriodEnd:"2026-12-07"}};
  const m=buildDashboardOverview({data:weekly});
  assert.equal(m.hoursUsed,50);assert.equal(m.budget.percent,20);assert.equal(m.budget.reset,"Dec 8, 2026");
  weekly.hours.budgetSpent=null;
  assert.equal(buildDashboardOverview({data:weekly}).budget.percent,null);
  const manual=buildDashboardOverview({data:{hours:{used:4,limit:10,remaining:6,budgetRecurrence:"monthly",budgetPeriodStart:"2026-12-01",budgetPeriodEnd:"2026-12-03"}}});
  assert.equal(manual.budget.percent,40);assert.equal(manual.budget.reset,null);
});
test("cost budget, exact hour allowance, rate estimates, and recurrence are distinct",()=>{
  const h={used:5,remaining:2,limit:10};
  const c={currency:"USD",remaining:80,limit:100,spent:20,remainingHours:1.5,remainingMinutes:90,recurrence:"never",periodStart:"2026-12-01",periodEnd:"2027-12-31"};
  const exact=buildDashboardOverview({data:{hours:h,costBudget:c}});
  assert.equal(exact.budget.kind,"money");assert.equal(exact.time.label,"Hours remaining");assert.equal(exact.time.value,2);
  assert.equal(exact.budget.reset,null);
  const estimate=buildDashboardOverview({data:{hours:{...h,remaining:null},costBudget:{...c,remainingHours:.5,remainingMinutes:30}}});
  assert.equal(estimate.time.label,"Estimated time");assert.equal(estimate.time.unit,"min");assert.equal(estimate.time.value,30);
  const unknown=buildDashboardOverview({data:{hours:{...h,remaining:null},costBudget:{...c,remainingHours:null,remainingMinutes:null}}});
  assert.equal(unknown.time.value,null);assert.equal(unknown.budget.remaining,80);
});
test("review counts use review columns only, and incomplete counts never become false zeroes",()=>{
  const workflow={configured:true,columns:[{stage:"review",taskCount:2},{stage:"review",taskCount:"4"},{stage:"in_progress",taskCount:99}]};
  const ready=buildDashboardOverview({workflow,workflowStatus:"ready"});
  assert.equal(ready.review.count,6);assert.equal(ready.review.hasStage,true);
  assert.equal(buildDashboardOverview({workflow,workflowStatus:"error"}).review.count,null);
  const partial=buildDashboardOverview({workflow:{...workflow,source:{truncated:true}},workflowStatus:"ready"});
  assert.equal(partial.review.count,6);assert.equal(partial.review.partial,true);
  const invalid=buildDashboardOverview({workflow:{configured:true,columns:[{stage:"review",taskCount:0.5},{stage:"review",taskCount:0.5}]},workflowStatus:"ready"});
  assert.equal(invalid.review.count,null);assert.equal(invalid.review.partial,true);
  const empty=buildDashboardOverview({workflow:{configured:true,columns:[]},workflowStatus:"ready"});
  assert.equal(empty.review.count,0);
});
