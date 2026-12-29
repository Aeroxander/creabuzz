import { ingredientStatuses, preparedDishes, recipeEntries } from "./helpers";
import type { SendAction, WorldInfo } from "./types";

const SECTION_HEADING_CLASS = "text-2xs font-semibold tracking-wide text-muted uppercase";
const PILL_BUTTON_CLASS =
  "shrink-0 rounded-full border border-mint-ink/40 bg-mint-ink/10 px-2.5 py-1 text-2xs font-semibold text-mint-ink transition hover:bg-mint-ink/20 focus-visible:outline-2 focus-visible:outline-mint-ink disabled:cursor-not-allowed disabled:opacity-40";

/**
 * Cookbook menu tab: configured recipes in display order with owned/required ingredient counts,
 * benefits and host-validated Cook actions, plus owned dishes that can be eaten for stamina.
 */
export function CookbookTab({
  activeWorld,
  selfInventory,
  selfEnergy,
  onAction,
}: {
  activeWorld: WorldInfo | null;
  selfInventory: Record<string, number>;
  selfEnergy: { current: number; max: number } | null;
  onAction: SendAction;
}) {
  const cooking = activeWorld?.cooking;
  if (!cooking) return null;
  const recipes = recipeEntries(cooking);
  const dishes = preparedDishes(cooking, selfInventory);
  const energyFull = selfEnergy !== null && selfEnergy.current >= selfEnergy.max;
  const canEat = selfEnergy !== null && !energyFull;
  const hasEdibleDish = dishes.some((dish) => typeof dish.energy === "number");
  return (
    <div className="flex flex-col gap-3">
      <section aria-labelledby="world-lab-cookbook-recipes">
        <h3 className={SECTION_HEADING_CLASS} id="world-lab-cookbook-recipes">
          Recipes
        </h3>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {recipes.map(({ id, recipe }) => {
            const name = recipe.name || id;
            const statuses = ingredientStatuses(recipe, selfInventory, activeWorld);
            const missing = statuses.filter((status) => status.missing > 0);
            const canCook = missing.length === 0;
            return (
              <li
                className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-black/20 p-3"
                data-testid={`world-lab-recipe-${id}`}
                key={id}
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="min-w-0 break-words text-sm font-semibold text-ink">{name}</h4>
                  <button
                    aria-label={`Cook ${name}`}
                    className={PILL_BUTTON_CLASS}
                    data-testid={`world-lab-cook-${id}`}
                    disabled={!canCook}
                    onClick={() => onAction("cook", { recipeId: id })}
                    type="button"
                  >
                    Cook
                  </button>
                </div>
                <ul className="mt-2 flex flex-col gap-1 text-xs">
                  {statuses.map((status) => (
                    <li className="flex items-center justify-between gap-2" key={status.item}>
                      <span className="min-w-0 break-words text-muted">{status.label}</span>
                      <span
                        className={`shrink-0 font-mono ${
                          status.missing === 0 ? "text-mint-ink" : "text-warn"
                        }`}
                      >
                        {status.have}/{status.required}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 flex flex-wrap gap-x-2 gap-y-0.5 text-2xs text-muted">
                  {typeof recipe.energy === "number" ? <span>Restores {recipe.energy} energy</span> : null}
                  {typeof recipe.sellPrice === "number" ? (
                    <span>Sells for {recipe.sellPrice} coins</span>
                  ) : null}
                </p>
                {missing.length > 0 ? (
                  <p className="mt-1 text-2xs text-warn">
                    Missing {missing.map((status) => `${status.label} ×${status.missing}`).join(", ")}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-labelledby="world-lab-cookbook-dishes" data-testid="world-lab-prepared-dishes">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <h3 className={SECTION_HEADING_CLASS} id="world-lab-cookbook-dishes">
            Prepared dishes
          </h3>
          {selfEnergy ? (
            <p className="font-mono text-2xs text-muted">
              Energy {selfEnergy.current.toFixed(1)} / {selfEnergy.max}
            </p>
          ) : null}
        </div>
        {dishes.length === 0 ? (
          <p className="mt-2 text-xs text-muted">No dishes yet. Cook a recipe to fill your pocket.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-1.5">
            {dishes.map((dish) => (
              <li
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2"
                data-testid={`world-lab-dish-${dish.item}`}
                key={dish.item}
              >
                <span className="min-w-0 break-words text-xs font-semibold text-ink">
                  {dish.name} <span className="font-mono text-muted">×{dish.count}</span>
                </span>
                {typeof dish.energy === "number" ? (
                  <button
                    aria-label={`Eat ${dish.name} (+${dish.energy} energy)`}
                    className={PILL_BUTTON_CLASS}
                    data-testid={`world-lab-eat-${dish.item}`}
                    disabled={!canEat}
                    onClick={() => onAction("eat", { item: dish.item })}
                    type="button"
                  >
                    Eat <span className="font-mono">+{dish.energy}</span>
                  </button>
                ) : typeof dish.sellPrice === "number" ? (
                  <span className="text-2xs text-muted">Ships for {dish.sellPrice} coins</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {hasEdibleDish && (selfEnergy === null || energyFull) ? (
          <p className="mt-1.5 text-2xs text-muted" data-testid="world-lab-eat-hint">
            {selfEnergy === null
              ? "Energy is unavailable right now."
              : "Energy is full — eat again after spending some."}
          </p>
        ) : null}
      </section>
    </div>
  );
}
