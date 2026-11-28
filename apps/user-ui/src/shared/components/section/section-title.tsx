import React from "react";

/** A section heading with a short accent bar underneath. */
const SectionTitle = ({ title }: { title: string }) => (
  <div>
    <h2 className="font-Poppins md:text-3xl text-xl font-semibold text-gray-900">{title}</h2>
    <span aria-hidden="true" className="mt-2 block h-1 w-16 rounded-full bg-amber-400" />
  </div>
);

export default SectionTitle;
